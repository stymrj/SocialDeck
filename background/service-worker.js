import { DEFAULT_PREFERENCES, DEFAULT_TEMPLATES, STORAGE_KEYS } from './config.js';
import { handleHttpStream } from './http-stream.js';
import { handleInternalMessage } from './message-router.js';

// Synchronous top-level event listener registration (MV3 service worker requirement)

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== 'install' && details.reason !== 'update') return;
  const existing = await chrome.storage.local.get([
    STORAGE_KEYS.LIBRARY,
    STORAGE_KEYS.DRAFTS,
    STORAGE_KEYS.TEMPLATES,
    STORAGE_KEYS.PREFERENCES,
  ]);

  const updates = {};
  if (!Array.isArray(existing[STORAGE_KEYS.LIBRARY])) {
    updates[STORAGE_KEYS.LIBRARY] = [];
  }
  if (!Array.isArray(existing[STORAGE_KEYS.DRAFTS])) {
    updates[STORAGE_KEYS.DRAFTS] = [];
  }
  if (!Array.isArray(existing[STORAGE_KEYS.TEMPLATES])) {
    updates[STORAGE_KEYS.TEMPLATES] = DEFAULT_TEMPLATES;
  }
  if (!existing[STORAGE_KEYS.PREFERENCES]) {
    updates[STORAGE_KEYS.PREFERENCES] = DEFAULT_PREFERENCES;
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'open-side-panel') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.windowId) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      const response = await handleInternalMessage(message, sender);
      sendResponse(response);
    } catch (error) {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : 'Unexpected extension error',
      });
    }
  })();
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  handleHttpStream(port);
});
