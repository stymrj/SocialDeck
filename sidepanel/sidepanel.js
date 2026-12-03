import { renderToolsMenu } from '../shared/tools-menu.js';
import { MESSAGE_TYPES, STORAGE_KEYS } from '../background/config.js';
import { renderDayStrip } from '../shared/day-strip.js';
import {
  canDownload,
  downloadMedia,
  launchTiles,
  mediaTile,
  postCard,
  saveMedia,
  savePost,
} from '../shared/media-grid.js';
import {
  analyzeHashtags,
  detectPlatformFromUrl,
  PLATFORM_META,
  splitIntoThreads,
} from '../shared/platform-utils.js';
import {
  getDrafts,
  getLastScanSnapshot,
  getLibraryItems,
  getPreferences,
  getScanHistory,
  saveDraft,
  setPreferences,
} from '../shared/storage-service.js';
import { initTabs } from '../shared/tabs.js';
import { showToast } from '../shared/toast.js';
import { icon, initTheme, openAndScan, platformMark, relativeTime, scanTab, withBusy } from '../shared/ui.js';

const openWorkspaceBtn = document.getElementById('open-workspace-btn');
const hero = document.getElementById('sp-hero');
const platformMarkHost = document.getElementById('sp-platform-mark');
const platformBadge = document.getElementById('sp-platform-badge');
const tabTitleEl = document.getElementById('sp-tab-title');
const scanBtn = document.getElementById('sp-scan-btn');
const launchHost = document.getElementById('sp-launch');
const urlForm = document.getElementById('sp-url-form');
const urlInput = document.getElementById('sp-url-input');
const urlBtn = document.getElementById('sp-url-btn');
const deepToggle = document.getElementById('sp-deep-toggle');
const dayStripHost = document.getElementById('sp-day-strip');
const scanEmptyNote = document.getElementById('scan-empty-note');
const scanHead = document.getElementById('scan-head');
const scanSummary = document.getElementById('scan-summary');
const scanResults = document.getElementById('scan-results');
const saveAllBtn = document.getElementById('sp-save-all-btn');
const downloadAllBtn = document.getElementById('sp-download-all-btn');

const draftForm = document.getElementById('sp-draft-form');
const draftPlatform = document.getElementById('sp-draft-platform');
const draftTitle = document.getElementById('sp-draft-title');
const draftBody = document.getElementById('sp-draft-body');
const meterLine = document.getElementById('sp-meter-line');
const copyBtn = document.getElementById('sp-copy-btn');

let currentActiveTab = null;
let currentSnapshot = null;

function reportScan(res) {
  if (res?.ok && res.snapshot) {
    renderSnapshot(res.snapshot);
    showToast(`Collected ${res.snapshot.mediaItems.length} media and ${res.snapshot.postLinks.length} posts.`, {
      tone: 'success',
    });
  } else if (res && !res.ok) {
    showToast(res.error || 'Could not scan the page.', { tone: 'error' });
  }
}

async function launch(request) {
  const res = await openAndScan({ ...request, deep: deepToggle.checked });
  reportScan(res);
  return res;
}

async function refreshActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentActiveTab = tab ?? null;

  const platform = detectPlatformFromUrl(tab?.url);
  platformMarkHost.replaceChildren(platformMark(platform, 38));

  if (platform) {
    hero.dataset.state = 'live';
    platformBadge.dataset.tone = 'live';
    platformBadge.replaceChildren();
    const dot = document.createElement('span');
    dot.className = 'live-dot is-pulsing';
    dot.setAttribute('aria-hidden', 'true');
    platformBadge.append(dot, document.createTextNode(`${PLATFORM_META[platform].label} ready`));
    tabTitleEl.textContent = tab.title || tab.url;
    scanBtn.hidden = false;
    launchHost.hidden = true;
  } else {
    hero.dataset.state = 'idle';
    platformBadge.dataset.tone = 'muted';
    platformBadge.textContent = 'Not a social page';
    tabTitleEl.textContent = 'Open a site below and it is scanned for you.';
    scanBtn.hidden = true;
    launchHost.hidden = false;
  }
}

async function refreshStrip() {
  const [scans, library, drafts] = await Promise.all([
    getScanHistory(),
    getLibraryItems(),
    getDrafts(),
  ]);
  const events = [
    ...scans.map((s) => ({ id: s.id, kind: 'scan', title: s.title, platform: s.platform, timestamp: s.scannedAt })),
    ...library.map((l) => ({ id: l.id, kind: 'library', title: l.title, platform: l.platform, timestamp: l.savedAt })),
    ...drafts.map((d) => ({ id: d.id, kind: 'draft', title: d.title, platform: d.platform, timestamp: d.updatedAt })),
  ];
  renderDayStrip(dayStripHost, { events, compact: true });
}

function renderSnapshot(snapshot) {
  currentSnapshot = snapshot ?? null;
  scanResults.replaceChildren();

  const total = (snapshot?.mediaItems?.length ?? 0) + (snapshot?.postLinks?.length ?? 0);
  if (!snapshot || total === 0) {
    scanEmptyNote.hidden = false;
    scanHead.hidden = true;
    scanEmptyNote.querySelector('h3').textContent = snapshot ? 'Nothing found on that page' : 'Nothing scanned yet';
    return;
  }

  scanEmptyNote.hidden = true;
  scanHead.hidden = false;
  const label = PLATFORM_META[snapshot.platform]?.label || snapshot.platform;
  scanSummary.textContent = `${label} · ${snapshot.mediaItems.length} media · ${snapshot.postLinks.length} posts · ${relativeTime(snapshot.scannedAt)}`;
  downloadAllBtn.disabled = !snapshot.mediaItems.some(canDownload);

  for (const media of snapshot.mediaItems.slice(0, 60)) {
    scanResults.append(mediaTile(media, snapshot));
  }
  for (const post of snapshot.postLinks.slice(0, 30)) {
    scanResults.append(postCard(post, snapshot));
  }
}

function updateDraftMeter() {
  const platform = draftPlatform.value;
  const limit = PLATFORM_META[platform]?.charLimit ?? 500;
  const text = draftBody.value;
  const { total } = analyzeHashtags(text);

  if (platform === 'threads') {
    const parts = splitIntoThreads(text, limit);
    const threadNote = parts.length > 1 ? ` · ${parts.length} thread posts` : '';
    meterLine.textContent = `${text.length} / ${limit} chars${threadNote} · ${total} hashtags`;
    meterLine.classList.toggle('is-over', false);
  } else {
    meterLine.textContent = `${text.length} / ${limit} chars · ${total} hashtags`;
    meterLine.classList.toggle('is-over', text.length > limit);
  }
}

scanBtn.addEventListener('click', async () => {
  if (!currentActiveTab?.id) return;
  const res = await withBusy(scanBtn, 'Scanning…', () => scanTab(currentActiveTab.id, { deep: deepToggle.checked }));
  reportScan(res);
});

urlForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = urlInput.value.trim();
  if (!value) {
    urlInput.focus();
    return;
  }
  const res = await withBusy(urlBtn, 'Opening…', () => launch({ url: value }));
  if (res?.ok) urlInput.value = '';
});

deepToggle.addEventListener('change', () => {
  void setPreferences({ deepScan: deepToggle.checked });
});

saveAllBtn.addEventListener('click', async () => {
  if (!currentSnapshot) return;
  const snapshot = currentSnapshot;
  const added = await withBusy(saveAllBtn, 'Saving…', async () => {
    let count = 0;
    for (const media of snapshot.mediaItems) {
      if (await saveMedia(media, snapshot, { silent: true })) count += 1;
    }
    for (const post of snapshot.postLinks) {
      if (await savePost(post, snapshot, { silent: true })) count += 1;
    }
    return count;
  });
  showToast(added ? `Saved ${added} items to Library.` : 'Everything is already in your Library.', {
    tone: added ? 'success' : 'info',
  });
});

downloadAllBtn.addEventListener('click', async () => {
  if (!currentSnapshot) return;
  const snapshot = currentSnapshot;
  const started = await withBusy(downloadAllBtn, 'Starting…', async () => {
    let count = 0;
    for (const media of snapshot.mediaItems.filter(canDownload)) {
      if (await downloadMedia(media, snapshot.platform, { silent: true })) count += 1;
    }
    return count;
  });
  showToast(started ? `Started ${started} downloads.` : 'Nothing here can be downloaded directly.', {
    tone: started ? 'success' : 'info',
  });
});

openWorkspaceBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_DASHBOARD });
});

draftPlatform.addEventListener('change', updateDraftMeter);
draftBody.addEventListener('input', updateDraftMeter);

draftForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!draftBody.value.trim()) {
    showToast('Enter post text before saving a draft.', { tone: 'error' });
    return;
  }
  await saveDraft({
    title: draftTitle.value.trim() || 'Side Panel Draft',
    platform: draftPlatform.value,
    body: draftBody.value,
  });
  draftTitle.value = '';
  draftBody.value = '';
  updateDraftMeter();
  showToast('Draft saved locally.', { tone: 'success' });
});

copyBtn.addEventListener('click', async () => {
  if (!draftBody.value) {
    showToast('Nothing to copy yet.');
    return;
  }
  await navigator.clipboard.writeText(draftBody.value);
  showToast('Copied draft text to clipboard.', { tone: 'success' });
});

chrome.tabs.onActivated.addListener(() => {
  void refreshActiveTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId !== currentActiveTab?.id && !changeInfo.url) return;
  if (changeInfo.url || changeInfo.title || changeInfo.status === 'complete') {
    void refreshActiveTab();
  }
});

chrome.windows.onFocusChanged.addListener(() => {
  void refreshActiveTab();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[STORAGE_KEYS.LAST_SCAN]) {
    const next = changes[STORAGE_KEYS.LAST_SCAN].newValue ?? null;
    if (next?.scannedAt !== currentSnapshot?.scannedAt) renderSnapshot(next);
  }
  if (changes[STORAGE_KEYS.SCAN_HISTORY] || changes[STORAGE_KEYS.LIBRARY] || changes[STORAGE_KEYS.DRAFTS]) {
    void refreshStrip();
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  void initTheme(document.getElementById('sp-theme-btn'));
  initTabs(document.getElementById('sp-tabs-root'));
  document.getElementById('sp-empty-art').append(icon('scan', 24));
  launchHost.append(launchTiles((platform) => launch({ platform })));
  deepToggle.checked = Boolean((await getPreferences()).deepScan);
  updateDraftMeter();
  await Promise.all([refreshActiveTab(), refreshStrip()]);
  renderSnapshot(await getLastScanSnapshot());
});

// Clearing removes the scan results only; saved library items are kept.
document.getElementById('sp-clear-btn').addEventListener('click', async () => {
  await chrome.storage.local.remove(STORAGE_KEYS.LAST_SCAN);
  location.reload();
});

renderToolsMenu(document.getElementById('sp-tools-menu'), (toolId) => {
  void chrome.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_DASHBOARD, hash: `tools/${toolId}` });
});
