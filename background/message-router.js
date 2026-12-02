import {
  detectPlatformFromUrl,
  parseAllowedTargetUrl,
  sanitizeFilename,
} from '../shared/platform-utils.js';
import { MESSAGE_TYPES, STORAGE_KEYS } from './config.js';
import { getSessionStatuses } from './session-service.js';
import { extractPageSnapshot } from './page-inspector.js';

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
        url: [
          'https://*.facebook.com/*',
          'https://*.instagram.com/*',
          'https://*.threads.com/*',
        ],
      });
      const formatted = tabs.map((tab) => ({
        id: tab.id,
        windowId: tab.windowId,
        active: Boolean(tab.active),
        title: tab.title || 'Untitled tab',
        url: tab.url || '',
        platform: detectPlatformFromUrl(tab.url),
      }));
      return { ok: true, tabs: formatted };
    }

    case MESSAGE_TYPES.SCAN_TAB: {
      const tabsApi = deps.tabsApi ?? chrome.tabs;

      let targetTab = null;
      if (Number.isInteger(message.tabId)) {
        targetTab = await tabsApi.get(message.tabId);
      } else {
        const [active] = await tabsApi.query({ active: true, currentWindow: true });
        targetTab = active ?? null;
      }

      if (!targetTab?.id || !targetTab.url) {
        return { ok: false, error: 'No active tab available to scan.' };
      }

      const platform = detectPlatformFromUrl(targetTab.url);
      if (!platform) {
        return {
          ok: false,
          error: 'Active tab is not on Facebook, Instagram, or Threads.',
        };
      }

      const scriptingApi = deps.scriptingApi ?? chrome.scripting;
      const results = await scriptingApi.executeScript({
        target: { tabId: targetTab.id },
        func: deps.extractPageSnapshot ?? extractPageSnapshot,
      });

      const snapshot = results?.[0]?.result ?? null;
      if (!snapshot) {
        return { ok: false, error: 'Could not read content from this tab.' };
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
      return { ok: true, snapshot };
    }

    case MESSAGE_TYPES.OPEN_DASHBOARD: {
      const tabsApi = deps.tabsApi ?? chrome.tabs;
      const dashboardUrl = (deps.getURL ?? chrome.runtime.getURL)('dashboard/dashboard.html');
      const existing = await tabsApi.query({ url: dashboardUrl });
      if (existing.length > 0 && existing[0].id) {
        await tabsApi.update(existing[0].id, { active: true });
        if (existing[0].windowId) {
          const windowsApi = deps.windowsApi ?? chrome.windows;
          await windowsApi.update(existing[0].windowId, { focused: true });
        }
        return { ok: true, tabId: existing[0].id };
      }
      const created = await tabsApi.create({ url: dashboardUrl });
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
