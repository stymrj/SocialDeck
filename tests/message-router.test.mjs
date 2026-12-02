import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_TYPES, STORAGE_KEYS } from '../background/config.js';
import { handleInternalMessage, normalizeSocialInput } from '../background/message-router.js';

test('GET_OPEN_SOCIAL_TABS annotates platform for matching tabs', async () => {
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.GET_OPEN_SOCIAL_TABS },
    {},
    {
      tabsApi: {
        query: async () => [
          { id: 10, windowId: 1, active: true, title: 'Feed', url: 'https://www.instagram.com/' },
          { id: 11, windowId: 1, active: false, title: 'Threads', url: 'https://www.threads.com/' },
        ],
      },
    },
  );

  assert.equal(res.ok, true);
  assert.equal(res.tabs.length, 2);
  assert.equal(res.tabs[0].platform, 'instagram');
  assert.equal(res.tabs[1].platform, 'threads');
});

test('SCAN_TAB rejects unsupported domains and persists valid snapshots', async () => {
  const bad = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB, tabId: 5 },
    {},
    {
      tabsApi: {
        get: async () => ({ id: 5, url: 'https://example.org/' }),
      },
    },
  );
  assert.equal(bad.ok, false);

  let stored = null;
  const fakeSnap = {
    platform: 'threads',
    title: 'Profile',
    url: 'https://www.threads.com/@test',
    mediaItems: [],
    postLinks: [],
    scannedAt: '2026-12-02T10:00:00.000Z',
  };
  const good = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB, tabId: 6 },
    {},
    {
      tabsApi: {
        get: async () => ({ id: 6, url: 'https://www.threads.com/@test' }),
      },
      scriptingApi: {
        executeScript: async () => [{ result: fakeSnap }],
      },
      storageApi: {
        get: async () => ({ [STORAGE_KEYS.SCAN_HISTORY]: [] }),
        set: async (obj) => {
          stored = obj;
        },
      },
    },
  );

  assert.equal(good.ok, true);
  assert.deepEqual(good.snapshot, fakeSnap);
  assert.deepEqual(stored[STORAGE_KEYS.LAST_SCAN], fakeSnap);
  assert.equal(stored[STORAGE_KEYS.SCAN_HISTORY].length, 1);
  assert.equal(stored[STORAGE_KEYS.SCAN_HISTORY][0].platform, 'threads');
});

test('DOWNLOAD_MEDIA blocks external URLs and allows Meta CDN URLs', async () => {
  const blocked = await handleInternalMessage(
    { type: MESSAGE_TYPES.DOWNLOAD_MEDIA, url: 'https://evil.example/payload.exe' },
    {},
    {},
  );
  assert.equal(blocked.ok, false);

  let downloadArgs = null;
  const ok = await handleInternalMessage(
    {
      type: MESSAGE_TYPES.DOWNLOAD_MEDIA,
      url: 'https://scontent.cdninstagram.com/v/photo.webp',
      filename: 'IG Post: 01',
      kind: 'image',
    },
    {},
    {
      downloadsApi: {
        download: async (opts) => {
          downloadArgs = opts;
          return 99;
        },
      },
    },
  );

  assert.equal(ok.ok, true);
  assert.equal(ok.downloadId, 99);
  assert.equal(downloadArgs.filename, 'socialdeck/IG-Post-01.webp');
});

test('INSPECT_URL_HEADERS enforces host allowlist and returns headers', async () => {
  const blocked = await handleInternalMessage(
    { type: MESSAGE_TYPES.INSPECT_URL_HEADERS, url: 'https://example.com/' },
    {},
    {},
  );
  assert.equal(blocked.ok, false);

  const ok = await handleInternalMessage(
    { type: MESSAGE_TYPES.INSPECT_URL_HEADERS, url: 'https://scontent.fbcdn.net/test.jpg', method: 'HEAD' },
    {},
    {
      fetchImpl: async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    },
  );

  assert.equal(ok.ok, true);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers['content-type'], 'image/jpeg');
});

test('unknown message action returns ok=false error', async () => {
  const res = await handleInternalMessage({ type: 'NON_EXISTENT' }, {}, {});
  assert.equal(res.ok, false);
});

test('normalizeSocialInput accepts links, bare hosts and @usernames', () => {
  assert.equal(normalizeSocialInput('@natgeo'), 'https://www.instagram.com/natgeo');
  assert.equal(normalizeSocialInput('natgeo', 'threads'), 'https://www.threads.com/@natgeo');
  assert.equal(normalizeSocialInput('instagram.com/p/abc'), 'https://instagram.com/p/abc');
  assert.equal(normalizeSocialInput('http://www.facebook.com/x'), 'https://www.facebook.com/x');
  assert.equal(normalizeSocialInput('  '), '');
});

test('OPEN_AND_SCAN opens a new tab when none is open, then scans it', async () => {
  const created = [];
  const snap = { platform: 'instagram', title: 'IG', url: 'https://www.instagram.com/', mediaItems: [], postLinks: [] };
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.OPEN_AND_SCAN, platform: 'instagram', deep: true },
    {},
    {
      settleMs: 0,
      tabsApi: {
        query: async () => [],
        create: async (props) => {
          created.push(props);
          return { id: 9 };
        },
        get: async () => ({ id: 9, url: 'https://www.instagram.com/', status: 'complete' }),
      },
      scriptingApi: {
        executeScript: async ({ args }) => {
          assert.equal(args[0].deep, true);
          return [{ result: snap }];
        },
      },
      storageApi: { get: async () => ({}), set: async () => {} },
    },
  );
  assert.equal(res.ok, true);
  assert.equal(res.created, true);
  assert.equal(res.tabId, 9);
  assert.deepEqual(created, [{ url: 'https://www.instagram.com/', active: true }]);
});

test('OPEN_AND_SCAN reuses an open platform tab and rejects other sites', async () => {
  const updated = [];
  const deps = {
    settleMs: 0,
    tabsApi: {
      query: async () => [
        { id: 3, windowId: 1, url: 'https://www.facebook.com/me', lastAccessed: 5 },
        { id: 4, windowId: 1, url: 'https://www.threads.net/@a', lastAccessed: 9 },
      ],
      update: async (id, props) => {
        updated.push([id, props]);
        return { id, windowId: 1 };
      },
      create: async () => {
        throw new Error('should not create');
      },
    },
    windowsApi: { update: async () => {} },
  };
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.OPEN_AND_SCAN, platform: 'threads', scan: false },
    {},
    deps,
  );
  assert.equal(res.ok, true);
  assert.equal(res.tabId, 4);
  assert.equal(res.created, false);
  assert.deepEqual(updated, [[4, { active: true }]]);

  const bad = await handleInternalMessage(
    { type: MESSAGE_TYPES.OPEN_AND_SCAN, url: 'https://example.com/x' },
    {},
    deps,
  );
  assert.equal(bad.ok, false);
});

test('SCAN_TAB without a tab id falls back to the most recent social tab', async () => {
  let scanned = null;
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB },
    {},
    {
      tabsApi: {
        query: async (q) => (q.active
          ? [{ id: 1, url: 'chrome-extension://abc/dashboard/dashboard.html' }]
          : [
            { id: 2, url: 'https://www.instagram.com/a', lastAccessed: 1 },
            { id: 7, url: 'https://www.facebook.com/b', lastAccessed: 8 },
          ]),
      },
      scriptingApi: {
        executeScript: async ({ target }) => {
          scanned = target.tabId;
          return [{ result: { platform: 'facebook', title: 't', url: 'u', mediaItems: [], postLinks: [] } }];
        },
      },
      storageApi: { get: async () => ({}), set: async () => {} },
    },
  );
  assert.equal(res.ok, true);
  assert.equal(scanned, 7);
});

test('OPEN_AND_SCAN does not reuse a tab whose query string points at other content', async () => {
  const created = [];
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.OPEN_AND_SCAN, url: 'https://www.facebook.com/photo.php?fbid=222', scan: false },
    {},
    {
      tabsApi: {
        query: async () => [{ id: 3, url: 'https://www.facebook.com/photo.php?fbid=111' }],
        create: async (props) => {
          created.push(props.url);
          return { id: 8 };
        },
      },
    },
  );
  assert.equal(res.created, true);
  assert.deepEqual(created, ['https://www.facebook.com/photo.php?fbid=222']);
});

test('scanning a Facebook video page replaces the stream placeholder with the MP4 file', async () => {
  const makeSnap = (url) => ({
    platform: 'facebook',
    title: 'Video',
    url,
    mediaItems: [
      { kind: 'image', url: 'https://scontent.xx.fbcdn.net/i.jpg', isBlobStream: false },
      { kind: 'video', url: 'https://scontent.xx.fbcdn.net/cover.jpg', posterUrl: '', isBlobStream: true },
    ],
    postLinks: [],
  });
  const snap = makeSnap('https://www.facebook.com/watch/?v=111');
  const scriptText = 'dash_mpd_debug.mpd?v=111&x","browser_native_sd_url":"https:\\/\\/video.xx.fbcdn.net\\/v\\/a_sd.mp4","browser_native_hd_url":"https:\\/\\/video.xx.fbcdn.net\\/v\\/a_hd.mp4"';
  let call = 0;
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB, tabId: 4 },
    {},
    {
      tabsApi: { get: async () => ({ id: 4, url: snap.url }) },
      scriptingApi: { executeScript: async () => [{ result: call++ === 0 ? snap : scriptText }] },
      storageApi: { get: async () => ({}), set: async () => {} },
    },
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.snapshot.mediaItems.map((m) => [m.kind, m.url, m.isBlobStream]), [
    ['video', 'https://video.xx.fbcdn.net/v/a_hd.mp4', false],
    ['image', 'https://scontent.xx.fbcdn.net/i.jpg', false],
  ]);
  assert.equal(res.snapshot.mediaItems[0].alt, 'Video (HD)');
  assert.equal(res.snapshot.mediaItems[0].postUrl, 'https://www.facebook.com/watch/?v=111');

  // A file for a different video must not remove the stream that was scanned.
  call = 0;
  const other = makeSnap('https://www.facebook.com/watch/?v=1119');
  const kept = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB, tabId: 4 },
    {},
    {
      tabsApi: { get: async () => ({ id: 4, url: other.url }) },
      scriptingApi: { executeScript: async () => [{ result: call++ === 0 ? other : scriptText }] },
      storageApi: { get: async () => ({}), set: async () => {} },
    },
  );
  assert.deepEqual(kept.snapshot.mediaItems.map((m) => m.isBlobStream), [false, false, true]);
});

test('scanning an Instagram reel replaces the stream placeholder with the MP4 file', async () => {
  const snap = {
    platform: 'instagram',
    title: 'Reel',
    url: 'https://www.instagram.com/reel/AbCdE1/',
    mediaItems: [{ kind: 'video', url: 'https://x.cdninstagram.com/cover.jpg', posterUrl: '', isBlobStream: true }],
    postLinks: [],
  };
  const scriptText = '{"code":"AbCdE1","video_versions":[{"url":"https:\\/\\/x.cdninstagram.com\\/v\\/reel.mp4"}]}';
  let call = 0;
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB, tabId: 4 },
    {},
    {
      tabsApi: { get: async () => ({ id: 4, url: snap.url }) },
      scriptingApi: { executeScript: async () => [{ result: call++ === 0 ? snap : scriptText }] },
      storageApi: { get: async () => ({}), set: async () => {} },
    },
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.snapshot.mediaItems.map((m) => [m.kind, m.url, m.isBlobStream, m.postUrl]), [
    ['video', 'https://x.cdninstagram.com/v/reel.mp4', false, 'https://www.instagram.com/p/AbCdE1/'],
  ]);
});
