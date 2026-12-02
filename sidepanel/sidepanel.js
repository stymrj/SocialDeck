import { MESSAGE_TYPES, STORAGE_KEYS } from '../background/config.js';
import { renderDayStrip } from '../shared/day-strip.js';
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
  getScanHistory,
  saveDraft,
  saveToLibrary,
} from '../shared/storage-service.js';
import { initTabs } from '../shared/tabs.js';
import { showToast } from '../shared/toast.js';

const openWorkspaceBtn = document.getElementById('open-workspace-btn');
const platformBadge = document.getElementById('sp-platform-badge');
const tabTitleEl = document.getElementById('sp-tab-title');
const scanBtn = document.getElementById('sp-scan-btn');
const dayStripHost = document.getElementById('sp-day-strip');
const scanEmptyNote = document.getElementById('scan-empty-note');
const scanSummary = document.getElementById('scan-summary');
const scanResults = document.getElementById('scan-results');

const draftForm = document.getElementById('sp-draft-form');
const draftPlatform = document.getElementById('sp-draft-platform');
const draftTitle = document.getElementById('sp-draft-title');
const draftBody = document.getElementById('sp-draft-body');
const meterLine = document.getElementById('sp-meter-line');
const copyBtn = document.getElementById('sp-copy-btn');

let currentActiveTab = null;

async function refreshActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentActiveTab = tab ?? null;

  const platform = detectPlatformFromUrl(tab?.url);
  if (platform) {
    platformBadge.dataset.tone = 'live';
    platformBadge.replaceChildren();
    const dot = document.createElement('span');
    dot.className = 'live-dot is-pulsing';
    dot.setAttribute('aria-hidden', 'true');
    platformBadge.append(dot, document.createTextNode(`${PLATFORM_META[platform].label} Live`));
    tabTitleEl.textContent = tab.title || tab.url;
    scanBtn.disabled = false;
  } else {
    platformBadge.dataset.tone = 'muted';
    platformBadge.textContent = '○ Standby';
    tabTitleEl.textContent = tab?.title || 'Open Facebook, Instagram, or Threads';
    scanBtn.disabled = true;
  }
}

async function refreshStrip() {
  const [scans, library, drafts] = await Promise.all([
    getScanHistory(),
    getLibraryItems(),
    getDrafts(),
  ]);
  const events = [
    ...scans.map((s) => ({
      id: s.id,
      kind: 'scan',
      title: s.title,
      platform: s.platform,
      timestamp: s.scannedAt,
    })),
    ...library.map((l) => ({
      id: l.id,
      kind: 'library',
      title: l.title,
      platform: l.platform,
      timestamp: l.savedAt,
    })),
    ...drafts.map((d) => ({
      id: d.id,
      kind: 'draft',
      title: d.title,
      platform: d.platform,
      timestamp: d.updatedAt,
    })),
  ];
  renderDayStrip(dayStripHost, { events, compact: true });
}

function renderSnapshot(snapshot) {
  if (!snapshot) {
    scanEmptyNote.hidden = false;
    scanSummary.hidden = true;
    scanResults.replaceChildren();
    return;
  }

  scanEmptyNote.hidden = true;
  scanSummary.hidden = false;
  const label = PLATFORM_META[snapshot.platform]?.label || snapshot.platform;
  scanSummary.textContent = `${label} · ${snapshot.mediaItems.length} media · ${snapshot.postLinks.length} posts`;

  scanResults.replaceChildren();

  for (const media of snapshot.mediaItems.slice(0, 20)) {
    const card = document.createElement('article');
    card.className = 'card';

    if (media.kind === 'image' && media.url.startsWith('https://')) {
      const img = document.createElement('img');
      img.src = media.url;
      img.alt = media.alt || 'Scanned social image';
      img.loading = 'lazy';
      card.append(img);
    } else if (media.posterUrl && media.posterUrl.startsWith('https://')) {
      const img = document.createElement('img');
      img.src = media.posterUrl;
      img.alt = media.alt || 'Scanned video poster';
      img.loading = 'lazy';
      card.append(img);
    }

    const p = document.createElement('p');
    p.className = 'scan-item-meta';
    p.textContent = media.alt || media.url;
    card.append(p);

    const footer = document.createElement('footer');

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-sm';
    saveBtn.textContent = 'Save';
    saveBtn.addEventListener('click', async () => {
      const { added } = await saveToLibrary({
        platform: snapshot.platform,
        kind: media.kind,
        title: media.alt || snapshot.title,
        url: media.url,
        previewUrl: media.posterUrl || (media.kind === 'image' ? media.url : ''),
      });
      showToast(added ? 'Saved item to Library.' : 'Already in your Library.', {
        tone: added ? 'success' : 'info',
      });
    });
    footer.append(saveBtn);

    if (!media.isBlobStream && media.url.startsWith('https://')) {
      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-sm btn-primary';
      dlBtn.textContent = 'Download';
      dlBtn.addEventListener('click', async () => {
        const res = await chrome.runtime.sendMessage({
          type: MESSAGE_TYPES.DOWNLOAD_MEDIA,
          url: media.url,
          kind: media.kind,
          platform: snapshot.platform,
        });
        showToast(res?.ok ? 'Download started.' : res?.error || 'Download failed.', {
          tone: res?.ok ? 'success' : 'error',
        });
      });
      footer.append(dlBtn);
    }

    card.append(footer);
    scanResults.append(card);
  }

  for (const post of snapshot.postLinks.slice(0, 10)) {
    const card = document.createElement('article');
    card.className = 'card';

    const p = document.createElement('p');
    p.className = 'scan-item-meta';
    p.textContent = post.snippet;
    card.append(p);

    const footer = document.createElement('footer');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-sm';
    saveBtn.textContent = 'Save Post';
    saveBtn.addEventListener('click', async () => {
      const { added } = await saveToLibrary({
        platform: snapshot.platform,
        kind: 'post',
        title: post.snippet.slice(0, 120),
        url: post.url,
      });
      showToast(added ? 'Post saved to Library.' : 'Post already saved.', {
        tone: added ? 'success' : 'info',
      });
    });

    const openLink = document.createElement('a');
    openLink.className = 'btn btn-sm';
    openLink.href = post.url;
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = 'Open';

    footer.append(saveBtn, openLink);
    card.append(footer);
    scanResults.append(card);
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
  scanBtn.disabled = true;
  scanBtn.textContent = 'Scanning…';
  try {
    const res = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.SCAN_TAB,
      tabId: currentActiveTab.id,
    });
    if (res?.ok && res.snapshot) {
      renderSnapshot(res.snapshot);
      await refreshStrip();
      showToast(`Collected ${res.snapshot.mediaItems.length} media and ${res.snapshot.postLinks.length} posts.`, {
        tone: 'success',
      });
    } else {
      showToast(res?.error || 'Could not scan active tab.', { tone: 'error' });
    }
  } finally {
    scanBtn.disabled = false;
    scanBtn.textContent = 'Scan Page';
  }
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
  await refreshStrip();
  showToast('Draft saved locally.', { tone: 'success' });
});

copyBtn.addEventListener('click', async () => {
  if (!draftBody.value) return;
  await navigator.clipboard.writeText(draftBody.value);
  showToast('Copied draft text to clipboard.', { tone: 'success' });
});

chrome.tabs.onActivated.addListener(() => {
  void refreshActiveTab();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    void refreshActiveTab();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[STORAGE_KEYS.SCAN_HISTORY] || changes[STORAGE_KEYS.LIBRARY] || changes[STORAGE_KEYS.DRAFTS]) {
    void refreshStrip();
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  initTabs(document.getElementById('sp-tabs-root'));
  updateDraftMeter();
  await Promise.all([refreshActiveTab(), refreshStrip()]);
  const lastScan = await getLastScanSnapshot();
  renderSnapshot(lastScan);
});
