/**
 * Extension configuration constants and default local storage schema.
 */

export const PORT_NAMES = Object.freeze({
  HTTP_STREAM: 'socialdeck:http-stream:v1',
});

export const STORAGE_KEYS = Object.freeze({
  LIBRARY: 'libraryItems',
  DRAFTS: 'drafts',
  TEMPLATES: 'captionTemplates',
  LAST_SCAN: 'lastScanSnapshot',
  SCAN_HISTORY: 'scanHistory',
  PREFERENCES: 'preferences',
  TOOL_PROTECTED: 'toolProtected',
  TOOL_RUNS: 'toolRuns',
  TOOL_DATA: 'toolData',
  TOOL_SCHEDULES: 'toolSchedules',
});

export const DEFAULT_PREFERENCES = Object.freeze({
  defaultComposerPlatform: 'threads',
  appearance: 'light',
  deepScan: false,
});

export const DEFAULT_TEMPLATES = Object.freeze([
  {
    id: 'tpl-launch',
    title: 'Product Update',
    platform: 'threads',
    body: 'Shipping a fresh update today:\n\n1. Cleaner workflow\n2. Faster exports\n3. Better mobile readability\n\nWhat should we refine next?',
  },
  {
    id: 'tpl-ig-reel',
    title: 'Reel Breakdown',
    platform: 'instagram',
    body: 'Quick breakdown from today’s build.\n\nSave this post to revisit the checklist later.\n\n#creatorworkflow #contenttools #behindthescenes',
  },
]);

export const MESSAGE_TYPES = Object.freeze({
  GET_SESSION_STATUS: 'GET_SESSION_STATUS',
  GET_OPEN_SOCIAL_TABS: 'GET_OPEN_SOCIAL_TABS',
  SCAN_TAB: 'SCAN_TAB',
  OPEN_AND_SCAN: 'OPEN_AND_SCAN',
  FOCUS_TAB: 'FOCUS_TAB',
  OPEN_DASHBOARD: 'OPEN_DASHBOARD',
  DOWNLOAD_MEDIA: 'DOWNLOAD_MEDIA',
  INSPECT_URL_HEADERS: 'INSPECT_URL_HEADERS',
  GET_RULESET_STATUS: 'GET_RULESET_STATUS',
});
