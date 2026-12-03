import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterItems, INSTAGRAM_TOOLS, itemsToCsv, THREADS_TOOLS } from '../shared/tools/catalog.js';
import { createInstagramClient, differenceById, loadAll } from '../shared/tools/instagram.js';
import { createThreadsClient } from '../shared/tools/threads.js';
import { estimateDurationMs, FatalToolError, PACE_PRESETS, runBatch } from '../shared/tools/runner.js';

const pace = { minMs: 100, maxMs: 300, breakEvery: 2, breakMs: 5000 };
const items = [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }];

test('runBatch runs every item with jittered delays and breaks', async () => {
  const waits = [];
  const performed = [];
  const result = await runBatch({
    items,
    perform: async (item) => performed.push(item.id),
    pace,
    random: () => 0.5,
    sleep: async (ms) => {
      waits.push(ms);
      return true;
    },
  });
  assert.deepEqual(performed, ['1', '2', '3', '4']);
  assert.deepEqual(waits, [200, 5000, 200]);
  assert.deepEqual(result, { done: 4, failed: 0, total: 4, reason: 'completed', message: '' });
});

test('runBatch dry run never calls the action', async () => {
  let calls = 0;
  const result = await runBatch({ items, perform: async () => { calls += 1; }, pace, dryRun: true, sleep: async () => true });
  assert.equal(calls, 0);
  assert.equal(result.done, 4);
});

test('runBatch stops on abort, on fatal errors and after repeated failures', async () => {
  const controller = new AbortController();
  const stopped = await runBatch({
    items,
    perform: async () => {},
    pace,
    signal: controller.signal,
    sleep: async () => {
      controller.abort();
      return false;
    },
  });
  assert.equal(stopped.reason, 'stopped');
  assert.equal(stopped.done, 1);

  const fatal = await runBatch({
    items,
    perform: async (item) => {
      if (item.id === '2') throw new FatalToolError('limited', 'rate-limited');
    },
    pace,
    sleep: async () => true,
  });
  assert.equal(fatal.reason, 'fatal');
  assert.equal(fatal.done, 1);
  assert.equal(fatal.failed, 1);

  let attempts = 0;
  const failing = await runBatch({
    items,
    perform: async () => {
      attempts += 1;
      throw new Error('nope');
    },
    pace,
    sleep: async () => true,
  });
  assert.equal(failing.reason, 'too-many-failures');
  assert.equal(attempts, 3);
});

test('estimateDurationMs counts gaps and breaks', () => {
  assert.equal(estimateDurationMs(1, pace), 0);
  assert.equal(estimateDurationMs(5, pace), 4 * 200 + 2 * 5000);
  assert.ok(PACE_PRESETS.safe.minMs > PACE_PRESETS.fast.maxMs);
});

function fakeClient(routes, cookies = { ds_user_id: '42', csrftoken: 'tok' }) {
  const calls = [];
  const client = createInstagramClient({
    readCookie: async (name) => cookies[name] ?? null,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      const path = url.replace('https://www.instagram.com/api/v1/', '');
      const route = routes[path] ?? routes['*'];
      const { status = 200, body = { status: 'ok' } } = typeof route === 'function' ? route(init) : route;
      return { ok: status >= 200 && status < 300, status, url, json: async () => body };
    },
  });
  return { client, calls };
}

test('instagram client pages through following and sends session headers', async () => {
  const { client, calls } = fakeClient({
    'friendships/42/following/?count=100': {
      body: { users: [{ pk: 1, username: 'a', full_name: 'A', is_verified: true }], next_max_id: 'n1', status: 'ok' },
    },
    'friendships/42/following/?count=100&max_id=n1': {
      body: { users: [{ pk: 2, username: 'b', is_private: true }, { pk: 1, username: 'a' }], status: 'ok' },
    },
  });
  const loaded = await loadAll(client.sources.following);
  assert.deepEqual(loaded.map((u) => u.id), ['1', '2']);
  assert.equal(loaded[0].flags.verified, true);
  assert.equal(loaded[1].url, 'https://www.instagram.com/b/');
  assert.equal(calls[0].init.headers['X-CSRFToken'], 'tok');
  assert.equal(calls[0].init.credentials, 'include');
});

test('instagram actions post to the expected endpoints', async () => {
  const { client, calls } = fakeClient({ '*': {} });
  await client.actions.unfollow({ id: '7' });
  await client.actions.restrict({ id: '7' });
  await client.actions.deletePost({ id: '99' });
  assert.deepEqual(calls.map((c) => [c.init.method, c.url.replace('https://www.instagram.com/api/v1/', '')]), [
    ['POST', 'friendships/destroy/7/'],
    ['POST', 'web/restrict_action/restrict/'],
    ['POST', 'web/create/99/delete/'],
  ]);
  assert.equal(calls[1].init.body, 'target_user_id=7');
});

test('instagram client turns sign-out, rate limits and checkpoints into fatal errors', async () => {
  const signedOut = fakeClient({ '*': {} }, {});
  await assert.rejects(signedOut.client.sources.following(null), (e) => e.fatal && e.code === 'signed-out');

  const expired = fakeClient({ '*': { status: 401, body: { message: 'Please wait a few minutes', require_login: true } } });
  await assert.rejects(expired.client.actions.unfollow({ id: '1' }), (e) => e.code === 'signed-out');

  const limited = fakeClient({ '*': { status: 400, body: { message: 'feedback_required', spam: true, status: 'fail' } } });
  await assert.rejects(limited.client.actions.unfollow({ id: '1' }), (e) => e.code === 'rate-limited');

  const checkpoint = fakeClient({ '*': { status: 400, body: { message: 'checkpoint_required', status: 'fail' } } });
  await assert.rejects(checkpoint.client.actions.unfollow({ id: '1' }), (e) => e.code === 'checkpoint');

  const plain = fakeClient({ '*': { status: 400, body: { message: 'Not allowed', status: 'fail' } } });
  await assert.rejects(plain.client.actions.unfollow({ id: '1' }), (e) => !e.fatal && e.message === 'Not allowed');
});

test('catalogue tools reference real actions, and non-followers is following minus followers', async () => {
  const { client } = fakeClient({
    'friendships/42/following/?count=100': { body: { users: [{ pk: 1, username: 'a' }, { pk: 2, username: 'b' }] } },
    'friendships/42/followers/?count=100': { body: { users: [{ pk: 2, username: 'b' }, { pk: 3, username: 'c' }] } },
  });
  for (const tool of INSTAGRAM_TOOLS) assert.ok(!tool.action || tool.action === 'zip' || typeof client.actions[tool.action] === 'function', tool.id);
  const nonFollowers = await INSTAGRAM_TOOLS.find((t) => t.id === 'ig-unfollow-non-followers').load(client, {});
  assert.deepEqual(nonFollowers.map((u) => u.title), ['a']);
  const followBack = await INSTAGRAM_TOOLS.find((t) => t.id === 'ig-follow-back').load(client, {});
  assert.deepEqual(followBack.map((u) => u.title), ['c']);
  assert.deepEqual(differenceById([{ id: '1' }], []), [{ id: '1' }]);
});

test('filterItems and itemsToCsv', () => {
  const list = [
    { id: '1', title: 'alpha', subtitle: 'Al', flags: { verified: true }, timestamp: 100 },
    { id: '2', title: 'beta', subtitle: 'Be "B"', flags: { private: true }, timestamp: 300 },
  ];
  assert.deepEqual(filterItems(list, { query: 'BE' }).map((i) => i.id), ['2']);
  assert.deepEqual(filterItems(list, { flag: 'verified' }).map((i) => i.id), ['1']);
  assert.deepEqual(filterItems(list, { flag: 'public' }).map((i) => i.id), ['1']);
  assert.deepEqual(filterItems(list, { from: 200 }).map((i) => i.id), ['2']);
  assert.deepEqual(filterItems(list, { hideProtected: true, protectedIds: new Set(['1']) }).map((i) => i.id), ['2']);
  // An item whose id can change is protected under its stable key.
  const edited = [{ id: 'post|new text', protectKey: 'post', title: 'p', subtitle: '' }];
  assert.deepEqual(filterItems(edited, { hideProtected: true, protectedIds: new Set(['post']) }), []);
  assert.ok(itemsToCsv(list).includes('"Be ""B"""'));
});

test('itemsToCsv neutralises spreadsheet formulas', () => {
  const csv = itemsToCsv([{ id: '1', title: '=HYPERLINK("http://x","y")', subtitle: '@sum', url: '-1+1' }]);
  const row = csv.split('\r\n')[1];
  assert.equal(row, `"1","'=HYPERLINK(""http://x"",""y"")","'@sum","'-1+1"`);
});

test('comparison tools refuse a half-read list instead of reporting false non-followers', async () => {
  const { client } = fakeClient({
    'friendships/42/following/?count=100': { body: { users: [{ pk: 1, username: 'a' }, { pk: 2, username: 'b' }] } },
    'friendships/42/followers/?count=100': { body: { users: [{ pk: 2, username: 'b' }] } },
  });
  const controller = new AbortController();
  // Stop arrives while the first list is still loading, so the second is never read.
  const load = INSTAGRAM_TOOLS.find((t) => t.id === 'ig-unfollow-non-followers').load(client, {
    signal: controller.signal,
    onProgress: () => controller.abort(),
  });
  await assert.rejects(load, /stopped before both lists/);
});

function fakeThreads(routes) {
  const calls = [];
  const cookies = { ds_user_id: '42', csrftoken: 'tok' };
  const client = createThreadsClient({
    readCookie: async (name) => cookies[name] ?? null,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      const route = routes[url.replace('https://www.threads.com/api/v1/', '')] ?? routes['*'];
      const { status = 200, body = { status: 'ok' } } = route;
      return { ok: status >= 200 && status < 300, status, url, json: async () => body };
    },
  });
  return { client, calls };
}

test('threads client lists own posts and replies, and reposts by their original post', async () => {
  const mine = { pk: 10, code: 'abc', user: { pk: 42, username: 'me' }, caption: { text: 'hello' }, taken_at: 1700000000 };
  const theirs = { pk: 20, code: 'zzz', user: { pk: 7, username: 'them' }, caption: { text: 'original' } };
  const repost = { pk: 30, user: { pk: 42, username: 'me' }, text_post_app_info: { share_info: { reposted_post: theirs } } };
  const { client, calls } = fakeThreads({
    'text_feed/42/profile/': { body: { threads: [{ thread_items: [{ post: mine }] }, { thread_items: [{ post: theirs }] }, { thread_items: [{ post: repost }] }], status: 'ok' } },
    'text_feed/42/profile/replies/': {
      body: {
        threads: [
          { thread_items: [{ post: theirs }, { post: mine }] },
          // A self-reply: the parent is the user's own post and must not be offered for deletion.
          { thread_items: [{ post: { ...mine, pk: 11 } }, { post: { ...mine, pk: 12, text_post_app_info: { is_reply: true } } }] },
        ],
        status: 'ok',
      },
    },
    'text_feed/42/profile/reposts/': { body: { threads: [{ thread_items: [{ post: repost }] }], status: 'ok' } },
  });
  const posts = await loadAll(client.sources.posts);
  assert.deepEqual(posts.map((p) => p.id), ['10']);
  assert.equal(posts[0].url, 'https://www.threads.com/@me/post/abc');
  assert.equal(posts[0].flags.media, false);
  assert.deepEqual((await loadAll(client.sources.replies)).map((p) => p.id), ['10', '12']);
  assert.deepEqual((await loadAll(client.sources.reposts)).map((p) => p.id), ['20']);
  assert.equal(calls[0].init.headers['X-IG-App-ID'], '238260118697367');
});

test('threads actions post to the expected endpoints and every tool has an action', async () => {
  const { client, calls } = fakeThreads({ '*': {} });
  for (const tool of THREADS_TOOLS) assert.ok(!tool.action || tool.action === 'zip' || typeof client.actions[tool.action] === 'function', tool.id);
  await client.actions.deletePost({ id: '10' });
  await client.actions.unrepost({ id: '20' });
  await client.actions.unfollow({ id: '7' });
  assert.deepEqual(calls.map((c) => c.url.replace('https://www.threads.com/api/v1/', '')), [
    'media/10_42/delete/?media_type=TEXT_POST',
    'repost/delete_text_app_repost/',
    'friendships/destroy/7/',
  ]);
  assert.equal(calls[1].init.body, 'original_media_id=20');
  assert.ok(calls.every((c) => c.init.method === 'POST' && c.init.headers['X-CSRFToken'] === 'tok'));
});

test('extractFacebookVideos finds complete MP4 files and prefers HD', async () => {
  const { extractFacebookVideos } = await import('../shared/tools/facebook-video.js');
  const one = (id, sd, hd) => `{"url":"https:\\/\\/www.facebook.com\\/dash_mpd_debug.mpd?v=${id}&dummy=.mpd",`
    + `"browser_native_sd_url":${sd},"browser_native_hd_url":${hd}},"preferred_thumbnail":{"image":{"uri":"https:\\/\\/scontent.xx.fbcdn.net\\/t\\/${id}.jpg"}}`;
  const text = [
    one('111', '"https:\\/\\/video.xx.fbcdn.net\\/v\\/a_sd.mp4?oh=1\\u0026oe=2"', '"https:\\/\\/video.xx.fbcdn.net\\/v\\/a_hd.mp4?oh=3"'),
    'x'.repeat(7000),
    one('222', '"https:\\/\\/video.xx.fbcdn.net\\/v\\/b_sd.mp4"', 'null'),
    'x'.repeat(7000),
    // The same file again with a different signature is not a second video.
    one('111', 'null', '"https:\\/\\/video.xx.fbcdn.net\\/v\\/a_hd.mp4?oh=9"'),
    one('333', 'null', 'null'),
    one('444', '"javascript:alert(1)"', 'null'),
  ].join('');
  const videos = extractFacebookVideos(text);
  assert.deepEqual(videos.map((v) => [v.id, v.quality, v.url]), [
    ['111', 'HD', 'https://video.xx.fbcdn.net/v/a_hd.mp4?oh=3'],
    ['222', 'SD', 'https://video.xx.fbcdn.net/v/b_sd.mp4'],
  ]);
  assert.equal(videos[0].sdUrl, 'https://video.xx.fbcdn.net/v/a_sd.mp4?oh=1&oe=2');
  assert.equal(videos[0].posterUrl, 'https://scontent.xx.fbcdn.net/t/111.jpg');
  assert.deepEqual(extractFacebookVideos('nothing here'), []);

  // Two videos close together: the second has no id or cover of its own and must not borrow them.
  const near = `${one('555', '"https:\\/\\/video.xx.fbcdn.net\\/v\\/c.mp4"', 'null')}`
    + '"browser_native_sd_url":"https:\\/\\/video.xx.fbcdn.net\\/v\\/d.mp4","browser_native_hd_url":null'
    + `${one('666', '"https:\\/\\/video.xx.fbcdn.net\\/v\\/e.mp4"', 'null')}`;
  assert.deepEqual(extractFacebookVideos(near).map((v) => [v.id, v.posterUrl.split('/').pop()]), [
    ['555', '555.jpg'],
    ['', ''],
    ['666', '666.jpg'],
  ]);
});

test('Facebook client reads a list by scrolling and stops when nothing new appears', async () => {
  const { createFacebookClient } = await import('../shared/tools/facebook.js');
  const pages = [
    [{ id: 'a', title: 'Ann', url: 'https://www.facebook.com/a', image: '' }],
    [{ id: 'a', title: 'Ann', url: 'https://www.facebook.com/a', image: '' }, { id: 'b', title: 'Bob', url: 'https://www.facebook.com/b', image: '' }],
  ];
  const commands = [];
  const opened = [];
  const client = createFacebookClient({
    readCookie: async () => '1000',
    sleep: async () => {},
    windowsApi: { create: async (props) => { opened.push(props); return { tabs: [{ id: 5 }] }; } },
    tabsApi: {
      get: async () => ({ id: 5, status: 'complete', url: 'https://www.facebook.com/me/friends' }),
      update: async () => { throw new Error('should not navigate'); },
    },
    scriptingApi: {
      executeScript: async ({ target, args }) => {
        assert.equal(target.tabId, 5);
        commands.push(args[0]);
        return [{ result: { ok: true, items: pages[Math.min(commands.length - 1, pages.length - 1)] } }];
      },
    },
  });
  const friends = await loadAll(client.sources.friends);
  assert.deepEqual(friends.map((f) => [f.id, f.title, f.kind]), [['a', 'Ann', 'user'], ['b', 'Bob', 'user']]);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].url, 'https://www.facebook.com/me/friends');
  assert.equal(opened[0].focused, false);
  assert.deepEqual(commands.map((c) => c.scroll), [false, true, true, true, true]);
});

test('Facebook client actions open the right page, send the button steps and map failures', async () => {
  const { createFacebookClient } = await import('../shared/tools/facebook.js');
  const visits = [];
  const commands = [];
  let cookie = '1000';
  let result = { ok: true };
  const client = createFacebookClient({
    readCookie: async () => cookie,
    sleep: async () => {},
    windowsApi: { create: async ({ url }) => { visits.push(url); return { tabs: [{ id: 5 }] }; } },
    tabsApi: {
      get: async () => ({ id: 5, status: 'complete', url: 'https://www.facebook.com/' }),
      update: async (_id, { url }) => { visits.push(url); },
    },
    scriptingApi: { executeScript: async ({ args }) => { commands.push(args[0]); return [{ result }]; } },
  });

  await client.actions.unfriend({ id: 'a', url: 'https://www.facebook.com/a' });
  assert.deepEqual(visits, ['https://www.facebook.com/a']);
  assert.deepEqual(commands[0].steps.map((s) => [s.scope, s.labels[0]]), [['page', 'Friends'], ['menu', 'Unfriend'], ['dialog', 'Confirm']]);

  // Activity-log actions stay on the list page between items.
  const listUrl = 'https://www.facebook.com/me/allactivity?x=1';
  await client.actions.deletePost({ id: 'url:p1', listUrl });
  await client.actions.deletePost({ id: 'url:p2', listUrl });
  assert.deepEqual(visits, ['https://www.facebook.com/a', listUrl]);
  assert.deepEqual(commands[2].steps[0], { type: 'row', key: 'url:p2' });
  assert.equal(commands[2].steps[2].optional, true);
  assert.deepEqual(commands[2].steps[3], { type: 'gone', key: 'url:p2' });

  result = { ok: false, error: 'Could not find the "Joined" button.' };
  await assert.rejects(client.actions.leaveGroup({ id: 'g', url: 'https://www.facebook.com/groups/g/' }), (error) => !error.fatal && /Joined/.test(error.message));
  result = { ok: false, fatal: 'rate-limited' };
  await assert.rejects(client.actions.unfollow({ id: 'a', url: 'https://www.facebook.com/a' }), (error) => error.fatal && error.code === 'rate-limited');
  result = null;
  await assert.rejects(client.actions.unfollow({ id: 'a', url: 'https://www.facebook.com/a' }), /helper window/);

  // Stop pressed while the page loads: the item is not touched.
  result = { ok: true };
  const sent = commands.length;
  const pending = client.actions.unfriend({ id: 'z', url: 'https://www.facebook.com/z' });
  await client.cancel();
  await assert.rejects(pending, /Stopped before/);
  assert.equal(commands.filter((c) => c?.type === 'act').length, commands.slice(0, sent).filter((c) => c?.type === 'act').length);

  cookie = null;
  await assert.rejects(client.getSession(), (error) => error.fatal && error.code === 'signed-out');
  await assert.rejects(client.actions.unfriend({ id: 'a', url: 'https://www.facebook.com/a' }), (error) => error.code === 'signed-out');
});

test('every Facebook tool points at a real source and action', async () => {
  const { createFacebookClient } = await import('../shared/tools/facebook.js');
  const { FACEBOOK_TOOLS, TOOL_GROUPS } = await import('../shared/tools/catalog.js');
  const client = createFacebookClient({ readCookie: async () => '1' });
  assert.equal(FACEBOOK_TOOLS.length, 53);
  for (const tool of FACEBOOK_TOOLS) {
    if (tool.action !== null) assert.equal(typeof client.actions[tool.action], 'function', tool.id);
    assert.equal(typeof tool.load, 'function', tool.id);
    assert.ok(TOOL_GROUPS.includes(tool.group), tool.id);
    assert.equal(tool.confirmed, false);
  }
  assert.throws(() => client.groupMembers('https://example.com/groups/1'), /not a Facebook link/);
  assert.throws(() => client.idOf(''), /Enter a Facebook link/);
  assert.throws(() => client.messagesOf('https://www.facebook.com/nasa'), /link of a conversation/);
  assert.equal(typeof client.videosOf('nasa'), 'function');
  assert.equal(typeof client.reactorsOf('https://www.facebook.com/nasa/posts/1'), 'function');
});

test('follower tracker saves a snapshot and reports who left and who is new', async () => {
  const followers = { users: [{ pk: 1, username: 'a' }, { pk: 2, username: 'b' }] };
  const { client } = fakeClient({ 'friendships/42/followers/?count=100': { body: followers } });
  const data = {};
  const store = { get: async (key) => data[key] ?? null, set: async (key, value) => { data[key] = value; } };
  const notes = [];
  const options = { store, accountKey: 'instagram:42', onNote: (text) => notes.push(text) };
  const tracker = INSTAGRAM_TOOLS.find((t) => t.id === 'ig-tracker');
  assert.deepEqual(await tracker.load(client, options), []);
  assert.match(notes[0], /First snapshot saved \(2 followers\)/);

  followers.users = [{ pk: 2, username: 'b' }, { pk: 3, username: 'c' }];
  const changes = await tracker.load(client, options);
  assert.deepEqual(changes.map((c) => [c.title, c.list]), [['a', 'lost'], ['c', 'gained']]);
  assert.deepEqual(data['snapshot:instagram:42'].followers, [['2', 'b'], ['3', 'c']]);
  // Earlier changes stay listed on later loads.
  assert.equal((await tracker.load(client, options)).length, 2);
  assert.deepEqual(filterItems(changes, { flag: 'list:lost' }).map((c) => c.title), ['a']);
  await assert.rejects(tracker.load(client, { ...options, ownerId: '7' }), /account changed/);
  assert.deepEqual(data['snapshot:instagram:42'].followers, [['2', 'b'], ['3', 'c']]);
  // A stopped load would look like everyone left: it must not be saved.
  await assert.rejects(tracker.load(client, { ...options, signal: { aborted: true } }), /stopped/);
});

test('ghost followers are followers who liked none of the recent posts; backup tags each list', async () => {
  const { client } = fakeClient({
    'friendships/42/followers/?count=100': { body: { users: [{ pk: 1, username: 'a' }, { pk: 2, username: 'b' }] } },
    'friendships/42/following/?count=100': { body: { users: [{ pk: 9, username: 'z' }] } },
    'feed/user/42/?count=33': { body: { items: [{ pk: 70, code: 'X', media_type: 1, image_versions2: { candidates: [{ url: 'https://cdn/big.jpg' }, { url: 'https://cdn/small.jpg' }] } }] } },
    'media/70/likers/': { body: { users: [{ pk: 2, username: 'b' }] } },
  });
  const ghosts = await INSTAGRAM_TOOLS.find((t) => t.id === 'ig-ghosts').load(client, {});
  assert.deepEqual(ghosts.map((u) => u.title), ['a']);
  const backup = await INSTAGRAM_TOOLS.find((t) => t.id === 'ig-backup').load(client, {});
  assert.deepEqual(backup.map((i) => i.list), ['followers', 'followers', 'following', 'posts']);
  assert.match(itemsToCsv(backup).split('\r\n')[0], /"list"$/);
  assert.deepEqual(backup[3].media, [{ url: 'https://cdn/big.jpg', video: false }]);
});

test('zip archive is readable and video links are found in page data', async () => {
  const { createZip, crc32, extractMetaVideos, mediaFileName, dueItems, dayKey } = await import('../shared/tools/extras.js');
  assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686);
  const zip = createZip();
  assert.equal(zip.add('a.jpg', new Uint8Array([1, 2, 3])), 'a.jpg');
  assert.equal(zip.add('a.jpg', new Uint8Array([4])), 'a-2.jpg');
  const bytes = new Uint8Array(await zip.finish().arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0x50, 0x4b, 3, 4]);
  assert.equal(new DataView(bytes.buffer).getUint16(bytes.length - 22 + 10, true), 2);
  assert.equal(mediaFileName({ id: '7', timestamp: Date.UTC(2026, 0, 2) }, 1, { url: 'https://cdn/x.mp4?y=1', video: true }), '2026-01-02_7_2.mp4');

  const page = '{"code":"AbCdE1","image_versions2":{"candidates":[{"url":"https:\\/\\/cdn\\/p1.jpg"}]},"video_versions":[{"type":101,"url":"https:\\/\\/cdn\\/v1.mp4?a=1"},{"url":"https:\\/\\/cdn\\/v1-low.mp4"}]}'
    + ' {"video_versions":[{"url":"https:\\/\\/cdn\\/v1.mp4?a=2"}]} {"video_versions":null}';
  assert.deepEqual(extractMetaVideos(page), [{ id: 'AbCdE1', url: 'https://cdn/v1.mp4?a=1', posterUrl: 'https://cdn/p1.jpg' }]);

  const now = Date.UTC(2026, 5, 1, 12);
  const schedule = { queue: [1, 2, 3, 4], perDay: 3, day: dayKey(now), doneToday: 2 };
  assert.deepEqual(dueItems(schedule, now), [1]);
  assert.deepEqual(dueItems({ ...schedule, day: '2026-05-31' }, now), [1, 2, 3]);
  assert.deepEqual(dueItems({ ...schedule, paused: true }, now), []);
});

test('scheduled runs do the daily batch, keep the rest, and pause on a fatal error', async () => {
  const { addSchedule, readSchedules, runDueSchedules } = await import('../shared/tools/schedule.js');
  const { FatalToolError } = await import('../shared/tools/runner.js');
  const data = {};
  const storage = { get: async (key) => ({ [key]: data[key] }), set: async (values) => { Object.assign(data, structuredClone(values)); } };
  const acted = [];
  let userId = '42';
  let fail = null;
  const clients = {
    instagram: {
      getSession: async () => ({ userId }),
      actions: { unfollow: async (item) => { if (fail) throw fail; acted.push(item.id); } },
    },
  };
  const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id }));
  await addSchedule(storage, { platform: 'instagram', tool: { id: 't', title: 'Unfollow', verb: 'Unfollow', action: 'unfollow' }, ownerId: '42', items, perDay: 2 });
  let now = Date.UTC(2026, 5, 1, 12);
  const run = () => runDueSchedules({ storage, clients, sleep: async () => true, now: () => now, protectedIds: async () => new Set(['c']) });

  await run();
  assert.deepEqual(acted, ['a', 'b']);
  await run(); // same day: allowance used up
  assert.deepEqual(acted, ['a', 'b']);
  // A change made while a save is in flight must not be overwritten by it.
  const { changeSchedule, updateSchedule } = await import('../shared/tools/schedule.js');
  const id = (await readSchedules(storage))[0].id;
  await Promise.all([updateSchedule(storage, id, (entry) => ({ ...entry, message: 'x' })), changeSchedule(storage, id, 'pause')]);
  assert.deepEqual([(await readSchedules(storage))[0].message, (await readSchedules(storage))[0].paused], ['', true]);
  await changeSchedule(storage, id, 'resume');
  now += 86400000;
  await run(); // protected "c" is dropped, not acted on
  assert.deepEqual(acted, ['a', 'b', 'd', 'e']);
  let [schedule] = await readSchedules(storage);
  assert.deepEqual([schedule.done, schedule.failed, schedule.queue.length], [4, 0, 0]);

  await addSchedule(storage, { platform: 'instagram', tool: { id: 't', title: 'Unfollow', verb: 'Unfollow', action: 'unfollow' }, ownerId: '42', items, perDay: 5 });
  userId = '99';
  await run();
  schedule = (await readSchedules(storage))[1];
  assert.equal(schedule.paused, true);
  assert.match(schedule.message, /different account/);
  assert.equal(schedule.queue.length, 4); // nothing lost: "c" dropped as protected, the rest still queued
  userId = '42';
  fail = new FatalToolError('limited', 'rate-limited');
  data.toolSchedules[1].paused = false;
  await run();
  assert.equal((await readSchedules(storage))[1].queue.length, 4);
  assert.equal(acted.length, 4);
});

test('threads archive, counts and list tools post to the expected endpoints', async () => {
  const { client, calls } = fakeThreads({ '*': { body: { users: [{ pk: 5, username: 'eve' }] } } });
  await client.actions.archive({ id: '10' });
  await client.actions.hideCounts({ id: '10' });
  await client.actions.showCounts({ id: '10' });
  await client.actions.unmute({ id: '7' });
  await client.actions.unrestrict({ id: '7' });
  assert.deepEqual(calls.map((c) => c.url.replace('https://www.threads.com/api/v1/', '')), [
    'media/10_42/only_me/',
    'media/10_42/update_like_and_view_counts_visibility/',
    'media/10_42/update_like_and_view_counts_visibility/',
    'friendships/unmute_posts_or_story_from_follow/',
    'restrict_action/unrestrict/',
  ]);
  assert.equal(calls[1].init.body, 'like_and_view_counts_disabled=1');
  assert.equal(calls[2].init.body, 'like_and_view_counts_disabled=0');
  assert.deepEqual((await client.sources.restricted()).items.map((item) => item.title), ['eve']);
  for (const tool of THREADS_TOOLS) assert.ok(!tool.load || typeof tool.load === 'function', tool.id);
});
