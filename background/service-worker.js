import { DEFAULT_PREFERENCES, DEFAULT_TEMPLATES, STORAGE_KEYS } from './config.js';
import { handleHttpStream } from './http-stream.js';
import { handleInternalMessage } from './message-router.js';
import { createInstagramClient } from '../shared/tools/instagram.js';
import { createThreadsClient } from '../shared/tools/threads.js';
import { addSchedule, changeSchedule, runDueSchedules, SCHEDULE_ALARM } from '../shared/tools/schedule.js';

/** Scheduled batches run here so they continue with the dashboard closed. */
const scheduleClients = { instagram: createInstagramClient(), threads: createThreadsClient() };
function runSchedules() {
  return runDueSchedules({
    storage: chrome.storage.local,
    clients: scheduleClients,
    protectedIds: async (platform) => {
      const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_PROTECTED);
      return new Set(data[STORAGE_KEYS.TOOL_PROTECTED]?.[platform] ?? []);
    },
  });
}
const ensureAlarm = () => chrome.alarms.create(SCHEDULE_ALARM, { periodInMinutes: 30, delayInMinutes: 1 });
chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SCHEDULE_ALARM) void runSchedules();
});

// Synchronous top-level event listener registration (MV3 service worker requirement)

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== 'install' && details.reason !== 'update') return;
  ensureAlarm();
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
  updates[STORAGE_KEYS.PREFERENCES] = { ...DEFAULT_PREFERENCES, ...(existing[STORAGE_KEYS.PREFERENCES] ?? {}) };

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }
});

// sidePanel.open() must run inside the user gesture, so use the tab Chrome passes in
// instead of awaiting a tab query first.
chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'open-side-panel' || !tab?.windowId) return;
  void chrome.sidePanel.open({ windowId: tab.windowId });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'SCHEDULE_ADD' || message?.type === 'SCHEDULE_CHANGE') {
    (async () => {
      try {
        if (message.type === 'SCHEDULE_ADD') await addSchedule(chrome.storage.local, message.schedule);
        else await changeSchedule(chrome.storage.local, message.id, message.op);
        if (message.type === 'SCHEDULE_ADD' || message.op === 'resume') void runSchedules();
        sendResponse({ ok: true });
      } catch (error) {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Could not save the schedule.' });
      }
    })();
    return true;
  }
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
