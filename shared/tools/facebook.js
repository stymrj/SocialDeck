import { extractFacebookVideos } from './facebook-video.js';
import { FatalToolError } from './runner.js';

const ROOT = 'https://www.facebook.com';

/**
 * Runs inside a Facebook tab. Self-contained: it is injected with
 * `chrome.scripting.executeScript`, so it cannot use anything from this module.
 *
 * It only does what a person could do on the page: read the visible list, scroll, and
 * click buttons by their visible name. It sends no requests of its own.
 *
 * @param {{ type: 'collect', kind: 'people' | 'groups' | 'activity', scroll?: boolean }
 *   | { type: 'act', steps: object[] }} command
 */
export async function facebookPage(command) {
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const norm = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
  const visible = (el) => el.getClientRects().length > 0;
  const main = () => document.querySelector('[role="main"]') ?? document.body;

  if (/^\/(login|recover)/.test(location.pathname) || document.querySelector('#login_form, input[name="pass"]')) {
    return { ok: false, fatal: 'signed-out' };
  }
  if (/^\/checkpoint/.test(location.pathname)) return { ok: false, fatal: 'checkpoint' };
  // Only Facebook's own notices count; the same words inside a post or comment do not.
  const limited = () => [...document.querySelectorAll('[role="dialog"], [role="alert"]')]
    .some((notice) => /temporarily blocked|can.t use this feature right now|going too fast|misusing this feature/i
      .test(notice.innerText ?? ''));

  const RESERVED = new Set(['ads', 'bookmarks', 'business', 'events', 'friends', 'fundraisers', 'games', 'gaming',
    'groups', 'hashtag', 'help', 'home.php', 'l.php', 'login', 'marketplace', 'me', 'memories', 'messages',
    'notifications', 'pages', 'permalink.php', 'photo', 'photo.php', 'policies', 'privacy', 'reel', 'reels', 'saved',
    'search', 'settings', 'share', 'sharer', 'stories', 'story.php', 'video', 'videos', 'watch']);
  const GROUP_PAGES = new Set(['create', 'discover', 'feed', 'joins', 'notifications', 'search']);

  const parse = (href) => {
    try {
      const url = new URL(href, location.href);
      return /(^|\.)facebook\.com$/.test(url.hostname) ? url : null;
    } catch {
      return null;
    }
  };
  const profileOf = (href) => {
    const url = parse(href);
    if (!url) return null;
    const segs = url.pathname.split('/').filter(Boolean);
    if (url.pathname === '/profile.php') {
      const id = url.searchParams.get('id');
      return id ? { id, url: `${url.origin}/profile.php?id=${id}` } : null;
    }
    if (segs.length === 3 && segs[0] === 'people') return { id: segs[2], url: `${url.origin}${url.pathname}` };
    if (segs.length === 1 && !RESERVED.has(segs[0].toLowerCase()) && /^[\w.-]+$/.test(segs[0])) {
      return { id: segs[0].toLowerCase(), url: `${url.origin}/${segs[0]}` };
    }
    return null;
  };
  const groupOf = (href) => {
    const url = parse(href);
    if (!url) return null;
    const segs = url.pathname.split('/').filter(Boolean);
    if (segs.length !== 2 || segs[0] !== 'groups' || GROUP_PAGES.has(segs[1])) return null;
    return { id: segs[1], url: `${url.origin}/groups/${segs[1]}/` };
  };

  const linkItems = (root, keyOf, self) => {
    const found = new Map();
    for (const anchor of root.querySelectorAll('a[href]')) {
      const key = keyOf(anchor.href);
      if (!key || key.id === self) continue;
      const entry = found.get(key.id) ?? { id: key.id, url: key.url, title: '', image: '', note: '' };
      // The few lines around a name ("12 mutual friends", "Admin") are kept as a note.
      // The block is the largest one around the link that mentions nobody else.
      let block = anchor;
      for (let level = 0; level < 6 && block.parentElement && block.parentElement !== root; level++) {
        const others = [...block.parentElement.querySelectorAll('a[href]')].some((other) => {
          const otherKey = keyOf(other.href);
          return otherKey && otherKey.id !== key.id;
        });
        if (others) break;
        block = block.parentElement;
      }
      const around = norm(block.innerText);
      if (around.length > entry.note.length && around.length < 200) entry.note = around;
      const text = norm(anchor.textContent);
      if (text && !entry.title) entry.title = text.slice(0, 140);
      const img = anchor.querySelector('img, image');
      if (img && !entry.image) entry.image = img.src || img.getAttribute('xlink:href') || img.getAttribute('href') || '';
      found.set(key.id, entry);
    }
    return [...found.values()].filter((entry) => entry.title);
  };

  // Activity log: every entry has an options button; the entry is the block around it.
  // Other lists (blocked people, saved items) name their per-entry button differently.
  const ROW_BUTTONS = (command.rowLabels ?? ['action options', 'more options']).map((label) => label.toLowerCase());
  const listRoot = () => (command.inDialog ? [...document.querySelectorAll('[role="dialog"]')].filter(visible).pop() : null) ?? main();
  const rowButtons = () => [...listRoot().querySelectorAll('[aria-label], [role="button"]')]
    .filter((el) => {
      const name = norm(el.getAttribute('aria-label') ?? el.innerText).toLowerCase();
      return visible(el) && ROW_BUTTONS.some((label) => name === label || name.startsWith(`${label} `));
    });
  const stripTracking = (href) => {
    const url = parse(href);
    if (!url) return '';
    for (const name of [...url.searchParams.keys()]) if (name.startsWith('__')) url.searchParams.delete(name);
    url.hash = '';
    return url.toString();
  };
  const activityRows = () => {
    const buttons = rowButtons();
    const rows = [];
    for (const button of buttons) {
      let node = button.parentElement;
      let row = null;
      while (node && node !== document.body) {
        if (buttons.filter((other) => node.contains(other)).length > 1) break;
        if (node.querySelector('a[href]') || norm(node.innerText).length >= 20) {
          row = node;
          break;
        }
        node = node.parentElement;
      }
      if (!row) continue;
      const text = norm(row.innerText);
      const link = [...row.querySelectorAll('a[href]')].map((a) => stripTracking(a.href)).find(Boolean) ?? '';
      if (!link && !text) continue;
      rows.push({
        button,
        item: {
          // Several entries can link to the same post (two comments on it), so the text is part of the id.
          id: `${link}|${text.slice(0, 160)}`,
          // Protection follows the post itself, so it survives an edit to the text.
          protectKey: link || undefined,
          url: link,
          title: text.slice(0, 140) || link,
          image: row.querySelector('img')?.src ?? '',
        },
      });
    }
    return rows;
  };

  const scrollDown = async () => {
    // A list inside a dialog scrolls in its own box, not with the page.
    const box = command.inDialog
      ? [listRoot(), ...listRoot().querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY))
      : null;
    if (box) {
      const height = box.scrollHeight;
      box.scrollTop = height;
      await wait(1500);
      return box.scrollHeight > height;
    }
    if (command.up) {
      // A conversation loads older messages at the top of its own scrolling box.
      const thread = [...main().querySelectorAll('*')]
        .filter((el) => el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY))
        .sort((first, second) => second.scrollHeight - first.scrollHeight)[0];
      if (!thread) return false;
      const height = thread.scrollHeight;
      thread.scrollTop = 0;
      await wait(1500);
      return thread.scrollHeight > height;
    }
    const before = document.documentElement.scrollHeight;
    window.scrollTo(0, before);
    await wait(1500);
    return document.documentElement.scrollHeight > before;
  };

  if (command.type === 'collect') {
    if (command.scroll) await scrollDown();
    // The list sits on the user's own profile, whose links must not be listed as a friend.
    const self = location.pathname === '/profile.php'
      ? new URLSearchParams(location.search).get('id')
      : location.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
    let items = [];
    if (command.kind === 'people') items = linkItems(command.inDialog ? listRoot() : main(), profileOf, self);
    else if (command.kind === 'id') {
      const found = document.documentElement.innerHTML.match(/fb:\/\/(profile|page|group)\/(\d+)/);
      if (found) items = [{ id: found[2], url: location.href, title: `${found[2]} (${found[1]})`, image: '', note: norm(document.title) }];
    }
    else if (command.kind === 'videos') {
      const found = new Map();
      for (const anchor of main().querySelectorAll('a[href]')) {
        const url = parse(anchor.href);
        const id = url?.pathname.match(/\/(?:videos|reel)\/(?:[^/]+\/)?(\d+)/)?.[1] ?? (url?.pathname.startsWith('/watch') ? url.searchParams.get('v') : null);
        if (!id || found.has(id)) continue;
        found.set(id, {
          id, url: `${url.origin}/watch/?v=${id}`, image: anchor.querySelector('img')?.src ?? '',
          title: norm(anchor.getAttribute('aria-label') ?? anchor.innerText).slice(0, 140) || `Video ${id}`, note: '',
        });
      }
      items = [...found.values()];
    }
    else if (command.kind === 'messages') {
      // The same text can be sent more than once; counting from the newest keeps each copy apart as older ones load above.
      const copies = new Map();
      items = [...main().querySelectorAll('[role="row"]')]
        .map((row) => norm(row.innerText))
        .filter(Boolean)
        .reverse()
        .map((text) => {
          const copy = (copies.get(text) ?? 0) + 1;
          copies.set(text, copy);
          return { id: `${copy}|${text}`, url: location.href, title: text.slice(0, 140), image: '', note: text };
        })
        .reverse();
    }
    else if (command.kind === 'groups') items = linkItems(document.body, groupOf, null);
    else items = activityRows().map((row) => row.item);
    return { ok: true, items };
  }

  if (command.type === 'scripts') {
    return { ok: true, text: [...document.scripts].map((script) => script.textContent ?? '').filter((text) => text.includes('browser_native_')).join('\n') };
  }

  // Reads a profile without changing anything: is it reachable, and when was the latest visible post.
  if (command.type === 'peek') {
    const text = norm(main().innerText);
    // A shared post can carry the same notice, so it only counts on a page without posts.
    if (!document.querySelector('[role="article"]') && text.length < 600 && /this content isn.t available|this page isn.t available/i.test(text)) return { ok: true, note: 'Not available (deactivated or blocked)' };
    await scrollDown();
    // Age in days of a post timestamp as Facebook writes it, or null when it is not one.
    const ageOf = (name) => {
      if (/^just now/i.test(name)) return 0;
      if (/^yesterday/i.test(name)) return 1;
      const short = name.match(/^(\d+)\s?([mhdwy])\b/i);
      if (short) return Number(short[1]) * { m: 1 / 1440, h: 1 / 24, d: 1, w: 7, y: 365 }[short[2].toLowerCase()];
      const date = name.match(/^(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:,\s*(\d{4}))?/i);
      if (!date) return null;
      const now = new Date();
      let when = new Date(`${date[1]} ${date[2]}, ${date[3] ?? now.getFullYear()}`);
      // A date without a year is the most recent such day.
      if (!date[3] && when > now) when = new Date(`${date[1]} ${date[2]}, ${now.getFullYear() - 1}`);
      return Number.isNaN(when.getTime()) ? null : Math.max(0, Math.floor((now - when) / 86400000));
    };
    // The newest post wins wherever it sits: a pinned post comes first but can be older or newer than the rest.
    const latest = [...document.querySelectorAll('[role="article"] a[href]')]
      .map((a) => norm(a.getAttribute('aria-label') ?? a.innerText))
      .map((name) => ({ name, age: ageOf(name) }))
      .filter((entry) => entry.age !== null)
      .sort((first, second) => first.age - second.age)[0];
    return { ok: true, note: latest ? `Latest post: ${latest.name}` : 'No visible posts', ageDays: latest ? latest.age : null };
  }

  // Set from the extension when the user presses Stop; checked before every click.
  globalThis.socialDeckStop = false;
  const stopped = () => globalThis.socialDeckStop === true;
  const STOPPED = { ok: false, error: 'Stopped before this item was changed.' };

  const clicked = new Set();
  // The dialog a list entry sits in; its confirmation opens in a different one.
  let rowDialog = null;
  const clickNamed = async (step) => {
    const labels = step.labels.map((label) => label.toLowerCase());
    const deadline = Date.now() + (step.timeout ?? 8000);
    let seen = [];
    for (;;) {
      const scopes = step.scope === 'page'
        ? [main()]
        : [...document.querySelectorAll(step.scope === 'dialog' ? '[role="dialog"]' : '[role="menu"], [role="listbox"], [role="dialog"]')]
          .filter((scope) => scope !== rowDialog);
      const named = scopes
        .flatMap((scope) => [...scope.querySelectorAll('[role="button"], [role="menuitem"], [role="menuitemradio"], button')])
        .filter((el) => visible(el) && !clicked.has(el) && el.getAttribute('aria-disabled') !== 'true')
        .map((el) => ({
          el,
          // A menu entry holds its name and a description in separate elements, so each
          // piece of text is a candidate name as well as the whole.
          names: [
            norm(el.getAttribute('aria-label')),
            norm(el.innerText),
            ...[...el.querySelectorAll('*')].filter((part) => part.childElementCount === 0).map((part) => norm(part.textContent)),
          ].filter(Boolean).map((name) => name.toLowerCase()),
        }));
      const hit = named.find((entry) => entry.names.some((name) => labels.includes(name)))
        ?? named.find((entry) => entry.names.some((name) => labels.some((label) => name.startsWith(`${label} `))));
      if (stopped()) return 'stopped';
      if (hit) {
        hit.el.scrollIntoView({ block: 'center' });
        hit.el.click();
        clicked.add(hit.el);
        await wait(900);
        return null;
      }
      seen = [...new Set(named.map((entry) => entry.names[0]).filter(Boolean))].slice(0, 12);
      if (Date.now() >= deadline) return seen;
      await wait(300);
    }
  };

  const openRow = async (step) => {
    let idle = 0;
    for (let round = 0; round < 60; round++) {
      if (stopped()) return 'stopped';
      const row = activityRows().find((entry) => entry.item.id === step.key);
      if (row) {
        row.button.scrollIntoView({ block: 'center' });
        rowDialog = row.button.closest('[role="dialog"]');
        row.button.click();
        clicked.add(row.button);
        await wait(900);
        return true;
      }
      idle = (await scrollDown()) ? 0 : idle + 1;
      if (idle >= 3) break;
    }
    return false;
  };

  for (const step of command.steps) {
    if (stopped()) return STOPPED;
    if (step.type === 'gone') {
      let present = true;
      for (let tries = 0; tries < 20 && present; tries++) {
        present = activityRows().some((entry) => entry.item.id === step.key);
        if (present) await wait(300);
      }
      if (present) {
        if (limited()) return { ok: false, fatal: 'rate-limited' };
        return { ok: false, error: 'Facebook did not remove this entry. It may need a confirmation this tool does not know.' };
      }
      continue;
    }
    if (step.type === 'row') {
      const opened = await openRow(step);
      if (opened === 'stopped') return STOPPED;
      if (!opened) {
        return { ok: false, error: 'Could not find this entry on the page any more. Reload the list.' };
      }
      continue;
    }
    const seen = await clickNamed(step);
    if (seen === 'stopped') return STOPPED;
    if (seen === null || step.optional) continue;
    if (limited()) return { ok: false, fatal: 'rate-limited' };
    const found = seen.length ? ` Buttons found: ${seen.join(', ')}.` : ' No buttons were found there.';
    return { ok: false, error: `Could not find the "${step.labels[0]}" button.${found}` };
  }
  return limited() ? { ok: false, fatal: 'rate-limited' } : { ok: true };
}

const FATAL = {
  'signed-out': 'Facebook asked you to sign in again. Sign in, then try again.',
  checkpoint: 'Facebook wants you to confirm your identity. Open Facebook and complete the check.',
  'rate-limited': 'Facebook is limiting actions on this account right now. Wait a few hours before running more.',
};

const activityUrl = (category) => `${ROOT}/me/allactivity?activity_history=false&category_key=${category}&manage_mode=false&should_load_landing_page=false`;
const click = (scope, labels, extra = {}) => ({ type: 'click', scope, labels, ...extra });

/**
 * Facebook tools client. Facebook has no stable request API for these actions, so the
 * tools drive a real Facebook window instead: open the page, read the list, click the
 * same buttons a person would. The button names are English, so Facebook must be set to
 * English, and the helper window must stay open while a tool runs.
 *
 * @param {object} [deps]
 * @param {object} [deps.tabsApi]
 * @param {object} [deps.windowsApi]
 * @param {object} [deps.scriptingApi]
 * @param {(name: string) => Promise<string | null>} [deps.readCookie]
 * @param {(ms: number) => Promise<unknown>} [deps.sleep]
 * @param {(options: { url: string, filename: string }) => Promise<unknown>} [deps.download]
 */
export function createFacebookClient({ tabsApi, windowsApi, scriptingApi, readCookie, sleep, download } = {}) {
  const tabs = () => tabsApi ?? chrome.tabs;
  const windows = () => windowsApi ?? chrome.windows;
  const scripting = () => scriptingApi ?? chrome.scripting;
  const pause = sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
  const save = download ?? ((options) => chrome.downloads.download(options));
  const cookie = readCookie ?? (async (name) => (await chrome.cookies.get({ url: ROOT, name }))?.value ?? null);

  let tabId = null;
  let shownUrl = null;

  async function getSession() {
    const userId = await cookie('c_user');
    if (!userId) throw new FatalToolError('Sign in to Facebook in this browser, then try again.', 'signed-out');
    return { userId };
  }

  async function liveTab() {
    if (tabId === null) return null;
    try {
      return await tabs().get(tabId);
    } catch {
      return null;
    }
  }

  /** Shows `url` in the helper window. With `reuse`, a page that is already showing it is kept. */
  async function show(url, { reuse = false } = {}) {
    await getSession();
    const tab = await liveTab();
    if (tab && reuse && shownUrl === url) return;
    if (tab) {
      await tabs().update(tabId, { url });
    } else {
      const created = await windows().create({ url, type: 'popup', focused: false, width: 1100, height: 820 });
      tabId = created.tabs?.[0]?.id ?? null;
      if (tabId === null) throw new Error('Could not open a Facebook window.');
    }
    shownUrl = null;
    for (let tries = 0; tries < 100; tries++) {
      await pause(300);
      const current = await liveTab();
      if (!current) throw new Error('The Facebook helper window was closed.');
      if (current.status === 'complete' && /^https:/.test(current.url ?? '')) {
        await pause(1500);
        shownUrl = url;
        return;
      }
    }
    throw new Error('Facebook took too long to load.');
  }

  async function runInPage(command) {
    let result = null;
    try {
      const frames = await scripting().executeScript({ target: { tabId }, func: facebookPage, args: [command] });
      result = frames?.[0]?.result ?? null;
    } catch {
      result = null;
    }
    if (!result) {
      shownUrl = null;
      throw new Error('Could not read the Facebook page. Keep the Facebook helper window open.');
    }
    if (result.fatal) throw new FatalToolError(FATAL[result.fatal] ?? 'Facebook stopped the run.', result.fatal);
    if (!result.ok) throw new Error(result.error || 'The action did not complete.');
    return result;
  }

  /** A list read by scrolling. The cursor is the scroll round; three rounds with nothing new end it. */
  function scrolled(url, kind, toItem, { prep, extra = {} } = {}) {
    let known = new Set();
    let idle = 0;
    return async (cursor) => {
      if (!cursor) {
        known = new Set();
        idle = 0;
        await show(url);
        if (prep) await runInPage({ type: 'act', steps: prep });
      }
      const { items } = await runInPage({ type: 'collect', kind, scroll: Boolean(cursor), ...extra });
      const fresh = items.filter((item) => !known.has(item.id));
      for (const item of fresh) known.add(item.id);
      idle = fresh.length === 0 ? idle + 1 : 0;
      return { items: fresh.map(toItem), cursor: idle >= 3 ? null : String(Number(cursor ?? 0) + 1) };
    };
  }

  const toEntity = (kind) => (item) => ({
    id: item.id, kind, title: item.title, subtitle: item.note && item.note !== item.title ? item.note.replace(item.title, '').trim() : '', image: item.image, url: item.url, flags: {},
  });
  /** A list whose entries carry their own button, optionally inside a dialog opened by `prep`. */
  const buttonList = (listUrl, rowLabels, { prep, inDialog = false } = {}) => scrolled(listUrl, 'activity', (item) => ({
    id: item.id, kind: 'post', title: item.title, subtitle: '', image: item.image, url: item.url, listUrl, flags: {},
  }), { prep, extra: { rowLabels, inDialog } });
  const BLOCKING = `${ROOT}/settings/?tab=blocking`;
  const openBlockList = (section, link) => [click('page', [section, `Edit ${section}`]), click('dialog', [link, 'See list'], { optional: true, timeout: 4000 })];
  const LISTS = {
    blocked: { url: BLOCKING, rowLabels: ['Unblock'], prep: openBlockList('Block users', 'See your blocked list'), inDialog: true },
    restrictedList: { url: BLOCKING, rowLabels: ['Remove', 'Unrestrict'], prep: openBlockList('Restricted list', 'See your restricted list'), inDialog: true },
    messageBlocked: { url: BLOCKING, rowLabels: ['Unblock'], prep: openBlockList('Block messages', 'See your blocked list'), inDialog: true },
    saved: { url: `${ROOT}/saved`, rowLabels: ['More', 'More options'] },
    friendRows: { url: `${ROOT}/me/friends`, rowLabels: ['More', 'Friends'] },
  };
  const profileKey = (link) => {
    try {
      const url = new URL(link);
      const id = url.pathname === '/profile.php' ? url.searchParams.get('id') : url.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
      return id || undefined;
    } catch {
      return undefined;
    }
  };
  const listSource = (name) => buttonList(LISTS[name].url, LISTS[name].rowLabels, LISTS[name]);
  const pageUrl = (input, suffix = '') => {
    const text = String(input ?? '').trim();
    if (!text) throw new Error('Enter a Facebook link first.');
    const url = /^https?:\/\//i.test(text) ? text
      : /^([\w-]+\.)?facebook\.com\//i.test(text) ? `https://${text}`
      : `${ROOT}/${text.replace(/^@|^\/+/, '')}`;
    if (!/^https:\/\/([\w-]+\.)?facebook\.com\//i.test(url)) throw new Error('That is not a Facebook link.');
    if (!suffix) return url;
    // The suffix belongs on the path, before any tracking parameters of a shared link.
    const parsed = new URL(url);
    const profileId = parsed.pathname === '/profile.php' ? parsed.searchParams.get('id') : null;
    if (profileId) return `${parsed.origin}/profile.php?id=${profileId}&sk=${suffix.replace(/^\//, '')}`;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${suffix}`;
  };
  const activity = (category) => {
    const listUrl = activityUrl(category);
    return scrolled(listUrl, 'activity', (item) => ({
      id: item.id, kind: 'post', title: item.title, subtitle: '', image: item.image, url: item.url, listUrl, flags: {},
    }));
  };

  const sources = {
    friends: scrolled(`${ROOT}/me/friends`, 'people', toEntity('user')),
    following: scrolled(`${ROOT}/me/following`, 'people', toEntity('user')),
    groups: scrolled(`${ROOT}/groups/joins/`, 'groups', toEntity('group')),
    posts: activity('MANAGEPOSTSPHOTOSANDVIDEOS'),
    likes: activity('LIKEDPOSTS'),
    comments: activity('COMMENTSCLUSTER'),
    tags: activity('MANAGETAGSBYOTHERSCLUSTER'),
    hidden: activity('HIDDENFROMPROFILE'),
    timelinePosts: activity('STATUSCLUSTER'),
    wallPosts: activity('WALLCLUSTER'),
    storyReactions: activity('STORIESREACTIONS'),
    connections: activity('FRIENDS'),
    followHistory: activity('FOLLOWCLUSTER'),
    anonPosts: activity('ANONYMOUSAUTHORPOSTS'),
    sessions: activity('ACTIVESESSIONS'),
    blocked: listSource('blocked'),
    restrictedList: listSource('restrictedList'),
    messageBlocked: listSource('messageBlocked'),
    saved: listSource('saved'),
    // Protection is shared with the other friend tools, which key a friend by profile.
    friendRows: ((rows) => async (cursor) => {
      const page = await rows(cursor);
      return { ...page, items: page.items.map((item) => ({ ...item, protectKey: profileKey(item.url) })) };
    })(listSource('friendRows')),
    requests: scrolled(`${ROOT}/friends/requests`, 'people', toEntity('user')),
    suggestions: scrolled(`${ROOT}/friends/suggestions`, 'people', toEntity('user')),
    likedPages: scrolled(`${ROOT}/pages/?category=liked&ref=bookmarks`, 'people', toEntity('user')),
    discoverGroups: scrolled(`${ROOT}/groups/discover`, 'groups', toEntity('group')),
    sentRequests: activity('SENTFRIENDREQUESTS'),
    archived: activity('ARCHIVED'),
    trashed: activity('TRASH'),
    searches: activity('SEARCH'),
    watched: activity('VIDEOWATCH'),
    groupPosts: activity('GROUPPOSTS'),
    groupReactions: activity('GROUPREACTIONS'),
  };

  let cancelled = false;
  const act = async (steps) => {
    // Stop can arrive while the page is still loading, before anything is injected.
    if (cancelled) throw new Error('Stopped before this item was changed.');
    await runInPage({ type: 'act', steps });
  };
  const onProfile = (steps) => async (item) => {
    cancelled = false;
    await show(item.url);
    await act(steps);
  };
  const onActivityRow = (menuLabels) => async (item) => {
    cancelled = false;
    await show(item.listUrl, { reuse: true });
    await act([
      { type: 'row', key: item.id },
      click('menu', menuLabels),
      click('dialog', ['Delete', 'Move to trash', 'Move to Recycle bin', 'Move', 'Remove', 'Confirm'], { optional: true, timeout: 3000 }),
      // The confirmation is optional, so success is the entry leaving the list.
      { type: 'gone', key: item.id },
    ]);
  };

  const onListRow = (name, after) => async (item) => {
    cancelled = false;
    await listRow(name, after, item);
  };
  /** The row steps alone, for actions that have already started and must still honour Stop. */
  const listRow = async (name, after, item) => {
    const { rowLabels, prep, inDialog = false } = LISTS[name];
    const fresh = shownUrl !== item.listUrl;
    await show(item.listUrl, { reuse: true });
    if (cancelled) throw new Error('Stopped before this item was changed.');
    if (fresh && prep) await runInPage({ type: 'act', steps: prep });
    if (cancelled) throw new Error('Stopped before this item was changed.');
    await runInPage({ type: 'act', rowLabels, inDialog, steps: [{ type: 'row', key: item.id }, ...after, { type: 'gone', key: item.id }] });
  };

  /** The "..." button on a profile, under the names Facebook has used for it. */
  const OPTIONS = ['See options', 'Profile settings see more options', 'More'];

  /** Single-item actions. Each resolves on success and throws otherwise. */
  const actions = {
    unfriend: onProfile([click('page', ['Friends']), click('menu', ['Unfriend']), click('dialog', ['Confirm'])]),
    unfollow: onProfile([click('page', ['Following', 'Liked', 'Friends']), click('menu', ['Unfollow', 'Unfollow this Page'])]),
    leaveGroup: onProfile([click('page', ['Joined']), click('menu', ['Leave group']), click('dialog', ['Leave group'])]),
    deletePost: onActivityRow(['Move to trash', 'Move to Recycle bin', 'Delete']),
    unlike: onActivityRow(['Unlike', 'Remove reaction']),
    deleteComment: onActivityRow(['Delete']),
    removeTag: onActivityRow(['Remove tag']),
    block: onProfile([click('page', OPTIONS), click('menu', ['Block']), click('dialog', ['Confirm', 'Block'])]),
    poke: onProfile([click('page', OPTIONS), click('menu', ['Poke'])]),
    addFriend: onProfile([click('page', ['Add friend'])]),
    acceptRequest: onProfile([click('page', ['Respond', 'Confirm request', 'Confirm']), click('menu', ['Confirm'], { optional: true, timeout: 3000 })]),
    declineRequest: onProfile([click('page', ['Respond', 'Delete request']), click('menu', ['Delete request'], { optional: true, timeout: 3000 })]),
    cancelRequest: onActivityRow(['Cancel request', 'Delete']),
    unlikePage: onProfile([click('page', ['Liked', 'Following']), click('menu', ['Unlike', 'Unlike this Page'])]),
    joinGroup: onProfile([click('page', ['Join group'])]),
    unfollowGroup: onProfile([click('page', ['Joined']), click('menu', ['Unfollow group'])]),
    muteGroup: onProfile([click('page', ['Joined']), click('menu', ['Manage notifications']), click('dialog', ['Off']), click('dialog', ['Save'])]),
    archivePost: onActivityRow(['Archive', 'Move to archive']),
    hidePost: onActivityRow(['Hide from profile', 'Hide from timeline']),
    restore: onActivityRow(['Restore', 'Restore to profile']),
    restrictFriend: onProfile([click('page', ['Friends']), click('menu', ['Edit Friend List', 'Edit friend list']), click('dialog', ['Restricted']), click('dialog', ['Done', 'Save'], { optional: true, timeout: 3000 })]),
    blockMessages: onProfile([click('page', OPTIONS), click('menu', ['Block']), click('dialog', ['Block messages and calls']), click('dialog', ['Confirm', 'Block'])]),
    unhidePost: onActivityRow(['Add to profile', 'Show on profile', 'Unhide from profile']),
    endSession: onActivityRow(['Log out', 'Log Out']),
    unblock: onListRow('blocked', [click('dialog', ['Confirm', 'Unblock'], { optional: true, timeout: 3000 })]),
    unrestrict: onListRow('restrictedList', []),
    unblockMessages: onListRow('messageBlocked', [click('dialog', ['Confirm', 'Unblock'], { optional: true, timeout: 3000 })]),
    unsave: onListRow('saved', [click('menu', ['Unsave', 'Remove from saved'])]),
    /** Changes nothing: reports whether the profile is reachable and its latest visible post. */
    async checkProfile(item) {
      cancelled = false;
      await show(item.url);
      return { note: (await runInPage({ type: 'peek' })).note };
    },
    /** Unfriends only when the profile's latest visible post is from an earlier year or over a year old. */
    async unfriendInactive(item) {
      cancelled = false;
      await show(item.url);
      const { note, ageDays } = await runInPage({ type: 'peek' });
      if (!(ageDays > 365)) return { note: `Kept. ${note}` };
      await act([click('page', ['Friends']), click('menu', ['Unfriend']), click('dialog', ['Confirm'])]);
      return { note: `Unfriended. ${note}` };
    },
    /** Unfriends from the friends list only when the profile itself cannot be opened. */
    async unfriendDeactivated(item) {
      cancelled = false;
      if (!item.url) throw new Error('This entry has no profile link.');
      await show(item.url);
      const { note } = await runInPage({ type: 'peek' });
      if (!note.startsWith('Not available')) return { note: 'Kept. The profile is available.' };
      if (cancelled) throw new Error('Stopped before this item was changed.');
      await listRow('friendRows', [click('menu', ['Unfriend']), click('dialog', ['Confirm'])], item);
      return { note: 'Unfriended. The profile was not available.' };
    },
    limitComments: async (item) => {
      cancelled = false;
      await show(item.url);
      await act([
        click('page', ['Actions for this post']),
        click('menu', ['Who can comment on your post?']),
        click('dialog', ['Friends']),
        click('dialog', ['Done', 'Save'], { optional: true, timeout: 3000 }),
      ]);
    },
    /** Saves the full MP4 of one video through the browser's downloads. */
    async downloadVideo(item) {
      cancelled = false;
      await show(item.url);
      const { text } = await runInPage({ type: 'scripts' });
      const videos = extractFacebookVideos(text);
      // A page can embed other videos; only the chosen one, or the only one, is saved under its name.
      const video = videos.find((entry) => entry.id === item.id) ?? (videos.length === 1 ? videos[0] : undefined);
      if (!video) throw new Error('No downloadable video file was found on this page.');
      await save({ url: video.url, filename: `SocialDeck/facebook-video-${item.id}.mp4` });
      return { note: video.quality };
    },
    deleteEntry: onActivityRow(['Delete', 'Remove', 'Remove reaction', 'Unlike']),
  };

  /** Asks the page to make no further clicks for the item it is working on. */
  async function cancel() {
    cancelled = true;
    if (!(await liveTab())) return;
    try {
      await scripting().executeScript({ target: { tabId }, func: () => { globalThis.socialDeckStop = true; } });
    } catch {
      // The window is gone, so nothing is clicking.
    }
  }

  /** Lists built from a link the user enters. */
  const groupMembers = (input) => scrolled(pageUrl(input, '/members'), 'people', toEntity('user'));
  const idOf = (input) => scrolled(pageUrl(input), 'id', (item) => ({
    id: item.id, kind: 'user', title: item.title, subtitle: item.note, image: '', url: item.url, flags: {},
  }));
  const reactorsOf = (input) => scrolled(pageUrl(input), 'people', toEntity('user'), {
    prep: [click('page', ['All reactions:', 'See who reacted to this', 'All reactions'])],
    extra: { inDialog: true },
  });

  const videosOf = (input) => scrolled(pageUrl(input, '/videos'), 'videos', toEntity('post'));
  /** Messages of one conversation, read from the newest upwards. */
  const messagesOf = (input) => {
    const url = pageUrl(input);
    if (!/\/t\/[\w.-]+/.test(new URL(url).pathname)) throw new Error('Enter the link of a conversation, like facebook.com/messages/t/...');
    return scrolled(url, 'messages', (item) => ({
      // The CSV carries title and subtitle only, so a long message is kept whole in the subtitle.
      id: item.id, kind: 'post', title: item.title, subtitle: item.note.length > 140 ? item.note : '', image: '', url: item.url, flags: {},
    }), { extra: { up: true } });
  };

  return { getSession, sources, actions, cancel, groupMembers, idOf, reactorsOf, videosOf, messagesOf };
}
