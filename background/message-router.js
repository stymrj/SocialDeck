import {
  detectPlatformFromUrl,
  normalizeSocialInput,
  PLATFORM_META,
  SOCIAL_TAB_PATTERNS,
  parseAllowedTargetUrl,
  sanitizeFilename,
} from '../shared/platform-utils.js';
import { MESSAGE_TYPES, STORAGE_KEYS } from './config.js';
import { getSessionStatuses } from './session-service.js';
import { collectVideoScriptText, extractPageSnapshot } from './page-inspector.js';
import { extractFacebookVideos } from '../shared/tools/facebook-video.js';
import { extractMetaVideos } from '../shared/tools/extras.js';

export { normalizeSocialInput };

/**
 * Routes internal extension runtime messages from Popup, Side Panel, and Dashboard.
 * @param {object} message
 * @param {chrome.runtime.MessageSender} _sender
 * @param {object} [deps] Optional dependency overrides for unit testing
 */
export async function handleInternalMessage(message, _sender, deps = {}) {
  const action = message?.type;

  switch (action) {
    case MESSAGE_TYPES.GET_SESSION_STATUS: {
      const getStatuses = deps.getSessionStatuses ?? getSessionStatuses;
      const sessions = await getStatuses();
      return { ok: true, sessions };
    }

    case MESSAGE_TYPES.GET_OPEN_SOCIAL_TABS: {
      const tabsApi = deps.tabsApi ?? chrome.tabs;
      const tabs = await tabsApi.query({
        url: SOCIAL_TAB_PATTERNS,
      });
      const formatted = tabs.map((tab) => ({
        id: tab.id,
        windowId: tab.windowId,
        active: Boolean(tab.active),
        lastAccessed: tab.lastAccessed ?? 0,
        title: tab.title || 'Untitled tab',
        url: tab.url || '',
        platform: detectPlatformFromUrl(tab.url),
      }));
      return { ok: true, tabs: formatted };
    }

    case MESSAGE_TYPES.SCAN_TAB: {
      const tabsApi = deps.tabsApi ?? chrome.tabs;
      const targetTab = await resolveScanTarget(message.tabId, tabsApi);
      return scanTab(targetTab, message, deps);
    }

    case MESSAGE_TYPES.OPEN_AND_SCAN: {
      const tabsApi = deps.tabsApi ?? chrome.tabs;
      const opened = await openPlatformTab(message, deps);
      if (!opened.ok) return opened;
      if (message.scan === false) return opened;
      const ready = await waitForTabReady(opened.tabId, tabsApi, deps.readyTimeoutMs);
      // Feeds render after the load event, so give the page a moment before reading it.
      if (opened.created || opened.navigated) await delay(deps.settleMs ?? 1800);
      const result = await scanTab(ready, message, deps);
      return { ...result, tabId: opened.tabId, created: opened.created };
    }

    case MESSAGE_TYPES.FOCUS_TAB: {
      const tabsApi = deps.tabsApi ?? chrome.tabs;
      if (!Number.isInteger(message.tabId)) return { ok: false, error: 'No tab to switch to.' };
      const tab = await tabsApi.update(message.tabId, { active: true });
      await focusWindow(tab?.windowId, deps);
      return { ok: true, tabId: message.tabId };
    }

    case MESSAGE_TYPES.OPEN_DASHBOARD: {
      const tabsApi = deps.tabsApi ?? chrome.tabs;
      const dashboardUrl = (deps.getURL ?? chrome.runtime.getURL)('dashboard/dashboard.html');
      // An optional view to open, e.g. "tools/ig-tracker".
      const hash = /^[\w/-]{1,60}$/.test(message.hash ?? '') ? `#${message.hash}` : '';
      const existing = await tabsApi.query({ url: dashboardUrl });
      if (existing.length > 0 && existing[0].id) {
        await tabsApi.update(existing[0].id, hash ? { active: true, url: dashboardUrl + hash } : { active: true });
        await focusWindow(existing[0].windowId, deps);
        return { ok: true, tabId: existing[0].id };
      }
      const created = await tabsApi.create({ url: dashboardUrl + hash });
      return { ok: true, tabId: created.id };
    }

    case MESSAGE_TYPES.DOWNLOAD_MEDIA: {
      const parsed = parseAllowedTargetUrl(message.url);
      if (!parsed) {
        return {
          ok: false,
          error: 'Download blocked: only HTTPS URLs on Facebook, Instagram, Threads, or Meta CDNs are allowed.',
        };
      }
      const downloadsApi = deps.downloadsApi ?? chrome.downloads;
      const extGuess = inferExtension(parsed.pathname, message.kind);
      const base = sanitizeFilename(message.filename || `${message.platform || 'social'}-${Date.now()}`, 'asset');
      const downloadId = await downloadsApi.download({
        url: parsed.href,
        filename: `socialdeck/${base}.${extGuess}`,
        saveAs: Boolean(message.saveAs),
      });
      return { ok: true, downloadId };
    }

    case MESSAGE_TYPES.INSPECT_URL_HEADERS: {
      const parsed = parseAllowedTargetUrl(message.url);
      if (!parsed) {
        return {
          ok: false,
          error: 'Only HTTPS URLs on Facebook, Instagram, Threads, fbcdn.net, or cdninstagram.com can be inspected.',
        };
      }
      const fetchImpl = deps.fetchImpl ?? fetch;
      const abort = new AbortController();
      const method = message.method === 'GET' ? 'GET' : 'HEAD';
      const response = await fetchImpl(parsed.href, {
        method,
        credentials: message.includeCredentials ? 'include' : 'omit',
        signal: abort.signal,
      });
      const headers = Object.fromEntries(response.headers);
      if (response.body) {
        await response.body.cancel().catch(() => {});
      }
      return {
        ok: true,
        statusCode: response.status,
        url: parsed.href,
        headers,
      };
    }

    case MESSAGE_TYPES.GET_RULESET_STATUS: {
      const dnrApi = deps.dnrApi ?? chrome.declarativeNetRequest;
      const enabledRulesets = await dnrApi.getEnabledRulesets();
      return { ok: true, enabledRulesets };
    }

    default:
      return { ok: false, error: `Unknown message type: ${String(action)}` };
  }
}

function inferExtension(pathname, kind) {
  const match = pathname.match(/\.([a-z0-9]{2,5})$/i);
  if (match) return match[1].toLowerCase();
  return kind === 'video' ? 'mp4' : 'jpg';
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function focusWindow(windowId, deps) {
  if (!windowId) return;
  const windowsApi = deps.windowsApi ?? globalThis.chrome?.windows;
  if (windowsApi?.update) await windowsApi.update(windowId, { focused: true });
}

/**
 * Picks the tab to scan: the requested one, else the active tab when it is a social page,
 * else the social tab the user visited most recently.
 */
async function resolveScanTarget(tabId, tabsApi) {
  if (Number.isInteger(tabId)) {
    try {
      return await tabsApi.get(tabId);
    } catch {
      return null;
    }
  }
  const [active] = await tabsApi.query({ active: true, lastFocusedWindow: true });
  if (active && detectPlatformFromUrl(active.url)) return active;
  const social = await tabsApi.query({ url: SOCIAL_TAB_PATTERNS });
  social.sort((x, y) => (y.lastAccessed ?? 0) - (x.lastAccessed ?? 0));
  return social[0] ?? active ?? null;
}

async function waitForTabReady(tabId, tabsApi, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  let tab = await tabsApi.get(tabId);
  while (tab && tab.status !== 'complete' && Date.now() < deadline) {
    await delay(250);
    tab = await tabsApi.get(tabId);
  }
  return tab;
}

/**
 * Focuses an already-open tab for the platform (or the exact URL) or opens a new one.
 */
async function openPlatformTab(message, deps) {
  const tabsApi = deps.tabsApi ?? chrome.tabs;
  let targetUrl = '';
  let platform = message.platform;

  if (message.url) {
    const parsed = parseAllowedTargetUrl(normalizeSocialInput(message.url, message.platform));
    platform = detectPlatformFromUrl(parsed?.href);
    if (!parsed || !platform) {
      return { ok: false, error: 'Enter a Facebook, Instagram, or Threads link or @username.' };
    }
    targetUrl = parsed.href;
  } else if (PLATFORM_META[platform]) {
    targetUrl = PLATFORM_META[platform].homeUrl;
  } else {
    return { ok: false, error: 'Choose Facebook, Instagram, or Threads.' };
  }

  const focus = message.focus !== false;
  const open = (await tabsApi.query({ url: SOCIAL_TAB_PATTERNS }))
    .filter((tab) => detectPlatformFromUrl(tab.url) === platform)
    .sort((x, y) => (y.lastAccessed ?? 0) - (x.lastAccessed ?? 0));

  const sameUrl = (tab) => tabUrlKey(tab.url) === tabUrlKey(targetUrl);
  const existing = message.url ? open.find(sameUrl) : open[0];

  if (existing?.id) {
    if (focus) {
      await tabsApi.update(existing.id, { active: true });
      await focusWindow(existing.windowId, deps);
    }
    if (existing.discarded && tabsApi.reload) {
      await tabsApi.reload(existing.id);
      return { ok: true, tabId: existing.id, created: false, navigated: true, platform };
    }
    return { ok: true, tabId: existing.id, created: false, navigated: false, platform };
  }

  const created = await tabsApi.create({ url: targetUrl, active: focus });
  return { ok: true, tabId: created.id, created: true, navigated: true, platform };
}

// The query string stays in the key: Facebook addresses photos, stories and profiles
// by query parameter (photo.php?fbid=…), so only the hash and a trailing slash are ignored.
function tabUrlKey(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.host.replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
  } catch {
    return String(url ?? '');
  }
}

/** Puts complete video files first and drops the stream placeholders they replace. */
function mergeDirectVideos(snapshot, videos, postUrlOf = (id) => `https://www.facebook.com/watch/?v=${id}`) {
  if (videos.length === 0) return;
  const direct = videos.map((video) => ({
    id: video.id,
    kind: 'video',
    url: video.url,
    posterUrl: video.posterUrl,
    alt: video.quality ? `Video (${video.quality})` : 'Video',
    width: 0,
    height: 0,
    isBlobStream: false,
    source: 'page-data',
    // Without an id there is no link to this video; the page URL would point at the whole feed.
    postUrl: video.id ? postUrlOf(video.id) : '',
  }));
  const posters = new Set(direct.map((item) => item.posterUrl).filter(Boolean));
  const items = snapshot.mediaItems ?? [];
  const streams = items.filter((item) => item.kind === 'video' && item.isBlobStream);
  // The id must be a whole number in the URL, not the start or end of a longer one.
  const mentions = (url, id) => Boolean(id) && new RegExp(`(^|\\D)${id}(\\D|$)`).test(String(url ?? ''));
  // A stream is replaced only by a file known to be the same video: same cover, or same video id.
  const replaced = (stream) => direct.some((video) => (
    (stream.posterUrl && posters.has(stream.posterUrl))
    || mentions(stream.postUrl, video.id)
    || (streams.length === 1 && direct.length === 1 && mentions(snapshot.url, video.id))
  ));
  const rest = items.filter((item) => !streams.includes(item) || !replaced(item));
  // The page data does not always carry a thumbnail; on the video's own page the page cover is it.
  for (const video of direct) {
    if (!video.posterUrl && mentions(snapshot.url, video.id)) {
      video.posterUrl = (streams.length === 1 && streams[0].posterUrl) || snapshot.coverUrl || '';
    }
    delete video.id;
  }
  snapshot.mediaItems = [...direct, ...rest];
}

async function scanTab(targetTab, message, deps) {
  if (!targetTab?.id || !targetTab.url) {
    return {
      ok: false,
      code: 'NO_SOCIAL_TAB',
      error: 'No Facebook, Instagram, or Threads tab is open. Open one to scan it.',
    };
  }

  const platform = detectPlatformFromUrl(targetTab.url);
  if (!platform) {
    return {
      ok: false,
      code: 'NO_SOCIAL_TAB',
      error: 'This tab is not on Facebook, Instagram, or Threads. Open one to scan it.',
    };
  }

  const scriptingApi = deps.scriptingApi ?? chrome.scripting;
  let results;
  try {
    results = await scriptingApi.executeScript({
      target: { tabId: targetTab.id },
      func: deps.extractPageSnapshot ?? extractPageSnapshot,
      args: [{ deep: Boolean(message.deep), steps: Number(message.steps) || 6 }],
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    const hint = /frame|tab|page|show error/i.test(detail)
      ? 'The page is still loading or was closed. Reload it and scan again.'
      : 'Chrome blocked the scan on this page. Reload it and scan again.';
    return { ok: false, code: 'SCAN_FAILED', error: hint, tabId: targetTab.id };
  }

  const snapshot = results?.[0]?.result ?? null;
  if (!snapshot) {
    return { ok: false, code: 'SCAN_FAILED', error: 'Could not read content from this tab.', tabId: targetTab.id };
  }

  if (platform === 'instagram' || platform === 'threads') {
    try {
      const scripts = await scriptingApi.executeScript({
        target: { tabId: targetTab.id },
        func: deps.collectVideoScriptText ?? collectVideoScriptText,
      });
      const root = platform === 'instagram' ? 'https://www.instagram.com/p/' : 'https://www.threads.com/t/';
      mergeDirectVideos(snapshot, extractMetaVideos(scripts?.[0]?.result ?? ''), (id) => `${root}${id}/`);
    } catch {
      // The scan result is still useful without direct video files.
    }
  }

  if (platform === 'facebook') {
    try {
      const scripts = await scriptingApi.executeScript({
        target: { tabId: targetTab.id },
        func: deps.collectVideoScriptText ?? collectVideoScriptText,
      });
      mergeDirectVideos(snapshot, extractFacebookVideos(scripts?.[0]?.result ?? ''));
    } catch {
      // The scan result is still useful without direct video files.
    }
  }

  const storageApi = deps.storageApi ?? chrome.storage.local;
  let prevHistory = [];
  if (typeof storageApi.get === 'function') {
    const storedData = await storageApi.get(STORAGE_KEYS.SCAN_HISTORY);
    if (Array.isArray(storedData?.[STORAGE_KEYS.SCAN_HISTORY])) {
      prevHistory = storedData[STORAGE_KEYS.SCAN_HISTORY];
    }
  }
  const nextHistory = [
    {
      id: `${Date.now()}`,
      platform: snapshot.platform,
      title: snapshot.title,
      url: snapshot.url,
      mediaCount: snapshot.mediaItems?.length ?? 0,
      postCount: snapshot.postLinks?.length ?? 0,
      scannedAt: snapshot.scannedAt || new Date().toISOString(),
    },
    ...prevHistory,
  ].slice(0, 40);
  await storageApi.set({
    [STORAGE_KEYS.LAST_SCAN]: snapshot,
    [STORAGE_KEYS.SCAN_HISTORY]: nextHistory,
  });
  return { ok: true, snapshot, tabId: targetTab.id };
}
