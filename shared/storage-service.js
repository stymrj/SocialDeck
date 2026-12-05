import { DEFAULT_PREFERENCES, DEFAULT_TEMPLATES, STORAGE_KEYS } from '../background/config.js';

/**
 * Local storage helpers for library items, drafts, and caption templates.
 */

export async function getLibraryItems() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.LIBRARY);
  return Array.isArray(data[STORAGE_KEYS.LIBRARY]) ? data[STORAGE_KEYS.LIBRARY] : [];
}

export async function saveToLibrary(item) {
  const items = await getLibraryItems();
  const normalizedUrl = String(item.url ?? '').trim();
  const duplicate = items.find((entry) => entry.url === normalizedUrl && normalizedUrl);
  if (duplicate) {
    return { added: false, items };
  }

  const entry = {
    id: crypto.randomUUID(),
    platform: item.platform || 'unknown',
    kind: item.kind || 'post',
    title: String(item.title || 'Saved item').slice(0, 180),
    url: normalizedUrl,
    previewUrl: item.previewUrl || '',
    notes: String(item.notes || '').slice(0, 500),
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 12) : [],
    savedAt: new Date().toISOString(),
  };

  const next = [entry, ...items];
  await chrome.storage.local.set({ [STORAGE_KEYS.LIBRARY]: next });
  return { added: true, entry, items: next };
}

export async function deleteLibraryItem(id) {
  const items = await getLibraryItems();
  const next = items.filter((item) => item.id !== id);
  await chrome.storage.local.set({ [STORAGE_KEYS.LIBRARY]: next });
  return next;
}

export async function replaceLibraryItems(items) {
  await chrome.storage.local.set({ [STORAGE_KEYS.LIBRARY]: items });
}

export async function getDrafts() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.DRAFTS);
  return Array.isArray(data[STORAGE_KEYS.DRAFTS]) ? data[STORAGE_KEYS.DRAFTS] : [];
}

export async function saveDraft({ title, platform, body }) {
  const drafts = await getDrafts();
  const entry = {
    id: crypto.randomUUID(),
    title: String(title || 'Untitled Draft').slice(0, 120),
    platform: platform || 'threads',
    body: String(body || ''),
    updatedAt: new Date().toISOString(),
  };
  const next = [entry, ...drafts];
  await chrome.storage.local.set({ [STORAGE_KEYS.DRAFTS]: next });
  return { entry, drafts: next };
}

export async function updateDraft(id, { title, platform, body }) {
  const drafts = await getDrafts();
  const index = drafts.findIndex((draft) => draft.id === id);
  if (index === -1) return saveDraft({ title, platform, body });
  const entry = {
    ...drafts[index],
    title: String(title || 'Untitled Draft').slice(0, 120),
    platform: platform || 'threads',
    body: String(body || ''),
    updatedAt: new Date().toISOString(),
  };
  const next = [entry, ...drafts.filter((draft) => draft.id !== id)];
  await chrome.storage.local.set({ [STORAGE_KEYS.DRAFTS]: next });
  return { entry, drafts: next };
}

export async function deleteDraft(id) {
  const drafts = await getDrafts();
  const next = drafts.filter((draft) => draft.id !== id);
  await chrome.storage.local.set({ [STORAGE_KEYS.DRAFTS]: next });
  return next;
}

export async function getTemplates() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.TEMPLATES);
  return Array.isArray(data[STORAGE_KEYS.TEMPLATES]) ? data[STORAGE_KEYS.TEMPLATES] : [...DEFAULT_TEMPLATES];
}

export async function saveTemplate({ title, platform, body }) {
  const templates = await getTemplates();
  const entry = {
    id: crypto.randomUUID(),
    title: String(title || 'Custom Template').slice(0, 100),
    platform: platform || 'threads',
    body: String(body || ''),
  };
  const next = [entry, ...templates];
  await chrome.storage.local.set({ [STORAGE_KEYS.TEMPLATES]: next });
  return next;
}

export async function deleteTemplate(id) {
  const templates = await getTemplates();
  const next = templates.filter((tpl) => tpl.id !== id);
  await chrome.storage.local.set({ [STORAGE_KEYS.TEMPLATES]: next });
  return next;
}

export async function getPreferences() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PREFERENCES);
  return { ...DEFAULT_PREFERENCES, ...(data[STORAGE_KEYS.PREFERENCES] ?? {}) };
}

export async function setPreferences(patch) {
  const next = { ...(await getPreferences()), ...patch };
  await chrome.storage.local.set({ [STORAGE_KEYS.PREFERENCES]: next });
  return next;
}

export async function getLastScanSnapshot() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.LAST_SCAN);
  return data[STORAGE_KEYS.LAST_SCAN] ?? null;
}

export async function getScanHistory() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SCAN_HISTORY);
  return Array.isArray(data[STORAGE_KEYS.SCAN_HISTORY]) ? data[STORAGE_KEYS.SCAN_HISTORY] : [];
}

export async function exportAllExtensionData() {
  return chrome.storage.local.get(null);
}

export async function clearAllExtensionData() {
  const preferences = await getPreferences();
  await chrome.storage.local.clear();
  await chrome.storage.local.set({
    [STORAGE_KEYS.LIBRARY]: [],
    [STORAGE_KEYS.DRAFTS]: [],
    [STORAGE_KEYS.TEMPLATES]: DEFAULT_TEMPLATES,
    [STORAGE_KEYS.PREFERENCES]: preferences,
  });
}

/**
 * Triggers a local file download from a JSON or CSV string inside an extension UI page.
 * @param {string} filename
 * @param {string} content
 * @param {string} mimeType
 */
export function downloadTextFile(filename, content, mimeType = 'application/json') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
