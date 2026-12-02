import { MESSAGE_TYPES, STORAGE_KEYS } from '../background/config.js';
import { renderDayStrip } from '../shared/day-strip.js';
import {
  analyzeHashtags,
  formatBytes,
  PLATFORM_META,
  splitIntoThreads,
} from '../shared/platform-utils.js';
import { openSheetDialog } from '../shared/sheet.js';
import {
  clearAllExtensionData,
  deleteDraft,
  deleteLibraryItem,
  downloadTextFile,
  exportAllExtensionData,
  getDrafts,
  getLastScanSnapshot,
  getLibraryItems,
  getScanHistory,
  getTemplates,
  replaceLibraryItems,
  saveDraft,
  saveTemplate,
  saveToLibrary,
} from '../shared/storage-service.js';
import { runStreamDiagnostic } from '../shared/stream-client.js';
import { initTabs } from '../shared/tabs.js';
import { showToast } from '../shared/toast.js';

const navButtons = [...document.querySelectorAll('.nav-btn')];
const viewSections = [...document.querySelectorAll('.view-section')];
const versionEl = document.getElementById('dash-version');
const rulesBadge = document.getElementById('rules-badge');

// Topbar controls
const topbarLiveStatus = document.getElementById('topbar-live-status');
const topbarScanBtn = document.getElementById('topbar-scan-btn');

// Overview elements
const overviewRefreshBtn = document.getElementById('overview-refresh-btn');
const stripDateLabel = document.getElementById('strip-date-label');
const overviewDayStrip = document.getElementById('overview-day-strip');
const overviewSessions = document.getElementById('overview-sessions');
const overviewSummary = document.getElementById('overview-summary');
const openTabsCount = document.getElementById('open-tabs-count');
const openTabsContainer = document.getElementById('open-tabs-container');

// Inspector elements
const scanControlsForm = document.getElementById('scan-controls-form');
const inspectorTabSelect = document.getElementById('inspector-tab-select');
const refreshTabListBtn = document.getElementById('refresh-tab-list-btn');
const runScanBtn = document.getElementById('run-scan-btn');
const inspectorStatusText = document.getElementById('inspector-status-text');
const inspectorGrid = document.getElementById('inspector-grid');
const exportScanJsonBtn = document.getElementById('export-scan-json-btn');
const exportScanCsvBtn = document.getElementById('export-scan-csv-btn');
const filterTabs = [...document.querySelectorAll('#inspector-filters [role="tab"]')];

// Library elements
const libraryGrid = document.getElementById('library-grid');
const librarySearch = document.getElementById('library-search');
const libraryPlatformFilter = document.getElementById('library-platform-filter');
const openAddBookmarkBtn = document.getElementById('open-add-bookmark-btn');
const addBookmarkDialog = document.getElementById('add-bookmark-dialog');
const addBookmarkForm = document.getElementById('add-bookmark-form');
const bmCloseBtn = document.getElementById('bm-close-btn');
const exportLibraryBtn = document.getElementById('export-library-btn');
const importLibraryInput = document.getElementById('import-library-input');

// Composer elements
const composerForm = document.getElementById('composer-form');
const cmpPlatform = document.getElementById('cmp-platform');
const cmpTitle = document.getElementById('cmp-title');
const cmpBody = document.getElementById('cmp-body');
const cmpCharStat = document.getElementById('cmp-char-stat');
const cmpTagStat = document.getElementById('cmp-tag-stat');
const cmpSplitStat = document.getElementById('cmp-split-stat');
const cmpSaveTemplateBtn = document.getElementById('cmp-save-template-btn');
const cmpCopyAllBtn = document.getElementById('cmp-copy-all-btn');
const cmpClearBtn = document.getElementById('cmp-clear-btn');
const threadPreviewList = document.getElementById('thread-preview-list');
const templatesList = document.getElementById('templates-list');
const draftsList = document.getElementById('drafts-list');

// Diagnostics elements
const diagForm = document.getElementById('diag-form');
const diagUrlInput = document.getElementById('diag-url');
const diagStreamBtn = document.getElementById('diag-stream-btn');
const diagOutput = document.getElementById('diag-output');
const exportAllDataBtn = document.getElementById('export-all-data-btn');
const openClearDataBtn = document.getElementById('open-clear-data-btn');
const clearDataDialog = document.getElementById('clear-data-dialog');

// Detail slide-over sheet
const detailSheet = document.getElementById('detail-sheet');
const detailSheetEyebrow = document.getElementById('detail-sheet-eyebrow');
const detailSheetTitle = document.getElementById('detail-sheet-title');
const detailSheetBody = document.getElementById('detail-sheet-body');
const detailSheetFooter = document.getElementById('detail-sheet-footer');
const detailSheetClose = document.getElementById('detail-sheet-close');

let currentSnapshot = null;
let currentFilter = 'all';
let cachedSessions = null;
let cachedTabs = [];

function switchView(viewName) {
  for (const btn of navButtons) {
    const active = btn.dataset.view === viewName;
    if (active) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  }
  for (const section of viewSections) {
    section.hidden = section.dataset.section !== viewName;
  }
  const activeLabel = navButtons.find((b) => b.dataset.view === viewName)?.textContent?.trim() || 'Workspace';
  document.title = `${activeLabel} | SocialDeck`;
}

function openItemDetailSheet({ eyebrow, title, previewUrl, metadata = [], actions = [] }, triggerEl = null) {
  detailSheetEyebrow.textContent = eyebrow || 'Item Detail';
  detailSheetTitle.textContent = title || 'Details';
  detailSheetBody.replaceChildren();
  detailSheetFooter.replaceChildren();

  if (previewUrl && previewUrl.startsWith('https://')) {
    const img = document.createElement('img');
    img.src = previewUrl;
    img.alt = title || 'Preview asset';
    img.className = 'sheet-preview-img';
    detailSheetBody.append(img);
  }

  const dl = document.createElement('dl');
  dl.className = 'sheet-meta-dl';
  for (const row of metadata) {
    if (!row?.value) continue;
    const dt = document.createElement('dt');
    dt.textContent = row.label;
    const dd = document.createElement('dd');
    if (row.mono) dd.className = 'mono';
    if (row.tnum) dd.className = 'tnum';
    dd.textContent = row.value;
    dl.append(dt, dd);
  }
  detailSheetBody.append(dl);

  for (const action of actions) {
    detailSheetFooter.append(action);
  }

  openSheetDialog(detailSheet, triggerEl);
}

async function refreshOverviewAndTabs() {
  const [sessionRes, tabsRes, rulesRes, library, drafts, scanHistory] = await Promise.all([
    chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_SESSION_STATUS }),
    chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_OPEN_SOCIAL_TABS }),
    chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_RULESET_STATUS }),
    getLibraryItems(),
    getDrafts(),
    getScanHistory(),
  ]);

  cachedSessions = sessionRes?.ok ? sessionRes.sessions : {};
  cachedTabs = tabsRes?.ok ? tabsRes.tabs : [];

  const connectedCount = Object.values(cachedSessions).filter((s) => s?.connected).length;
  const activeRules = rulesRes?.ok ? rulesRes.enabledRulesets : [];
  const rulesActive = activeRules.includes('social_headers');

  renderTopbarStatus(connectedCount, cachedTabs);
  renderSessions(cachedSessions);
  renderOpenTabs(cachedTabs);
  renderWorkspaceSummary({
    libraryCount: library.length,
    draftsCount: drafts.length,
    scansCount: scanHistory.length,
    rulesActive,
  });
  populateTabSelect(cachedTabs);

  const stripEvents = [
    ...scanHistory.map((s) => ({
      id: s.id,
      kind: 'scan',
      title: s.title,
      platform: s.platform,
      timestamp: s.scannedAt,
      live: s.scannedAt === scanHistory[0]?.scannedAt,
      detail: s,
    })),
    ...library.map((l) => ({
      id: l.id,
      kind: 'library',
      title: l.title,
      platform: l.platform,
      timestamp: l.savedAt,
      detail: l,
    })),
    ...drafts.map((d) => ({
      id: d.id,
      kind: 'draft',
      title: d.title,
      platform: d.platform,
      timestamp: d.updatedAt,
      detail: d,
    })),
  ];

  stripDateLabel.textContent = new Date().toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  renderDayStrip(overviewDayStrip, {
    events: stripEvents,
    onSelect: (ev) => {
      const plat = PLATFORM_META[ev.platform]?.label || ev.platform;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn btn-primary';
      closeBtn.textContent = 'Done';
      closeBtn.addEventListener('click', () => detailSheet.close());

      openItemDetailSheet({
        eyebrow: `Timeline · ${ev.kind.toUpperCase()}`,
        title: ev.title,
        metadata: [
          { label: 'Platform', value: plat },
          { label: 'Recorded At', value: new Date(ev.timestamp).toLocaleString(), tnum: true },
          { label: 'URL', value: ev.detail?.url || '' },
        ],
        actions: [closeBtn],
      });
    },
  });

  rulesBadge.dataset.tone = rulesActive ? 'ok' : 'warn';
  rulesBadge.textContent = rulesActive ? '✓ Active' : '! Inactive';
}

function renderTopbarStatus(connectedCount, tabs) {
  topbarLiveStatus.replaceChildren();
  const pill = document.createElement('span');
  pill.className = 'status-pill tnum';

  if (tabs.length > 0) {
    const first = tabs[0];
    pill.dataset.tone = 'live';
    const dot = document.createElement('span');
    dot.className = 'live-dot is-pulsing';
    dot.setAttribute('aria-hidden', 'true');
    const plat = PLATFORM_META[first.platform]?.label || 'Social';
    pill.append(dot, document.createTextNode(`${plat} tab ready (${tabs.length} open)`));
  } else {
    pill.dataset.tone = connectedCount > 0 ? 'ok' : 'muted';
    pill.textContent = `${connectedCount} / 3 sessions connected`;
  }

  topbarLiveStatus.append(pill);
}

function renderSessions(sessions) {
  overviewSessions.replaceChildren();
  for (const key of ['facebook', 'instagram', 'threads']) {
    const info = sessions[key];
    if (!info) continue;

    const card = document.createElement('article');
    card.className = 'platform-card';

    const left = document.createElement('div');
    left.className = 'platform-card-info';

    const title = document.createElement('h3');
    title.className = 'platform-card-title';
    title.textContent = info.label;

    const sub = document.createElement('p');
    sub.className = 'platform-card-sub tnum';
    sub.textContent = info.connected
      ? info.accountId
        ? `Session ID ${info.accountId}`
        : 'Browser session active'
      : 'Not signed in';

    left.append(title, sub);

    const right = document.createElement('div');
    right.className = 'platform-card-actions';

    const badge = document.createElement('span');
    badge.className = 'status-pill';
    badge.dataset.tone = info.connected ? 'ok' : 'muted';
    badge.textContent = info.connected ? '✓ Connected' : '○ Signed out';

    const openBtn = document.createElement('a');
    openBtn.className = 'btn btn-sm btn-ghost';
    openBtn.href = info.homeUrl;
    openBtn.target = '_blank';
    openBtn.rel = 'noopener noreferrer';
    openBtn.textContent = 'Open ↗';
    openBtn.setAttribute('aria-label', `Open ${info.label}`);

    right.append(badge, openBtn);
    card.append(left, right);
    overviewSessions.append(card);
  }
}

function renderWorkspaceSummary({ libraryCount, draftsCount, scansCount, rulesActive }) {
  overviewSummary.replaceChildren();
  const rows = [
    { label: 'Library Items', value: String(libraryCount) },
    { label: 'Saved Drafts', value: String(draftsCount) },
    { label: 'Recorded Scans', value: String(scansCount) },
    { label: 'Header Rules', value: rulesActive ? 'Active' : 'Inactive' },
  ];

  for (const r of rows) {
    const div = document.createElement('div');
    div.className = 'summary-row';
    const dt = document.createElement('dt');
    dt.textContent = r.label;
    const dd = document.createElement('dd');
    dd.className = 'tnum';
    dd.textContent = r.value;
    div.append(dt, dd);
    overviewSummary.append(div);
  }
}

function renderOpenTabs(tabs) {
  openTabsCount.textContent = `${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`;
  openTabsContainer.replaceChildren();

  if (tabs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-inline';

    const p = document.createElement('p');
    p.textContent = 'No Facebook, Instagram, or Threads tabs are currently open in Chrome.';

    const row = document.createElement('div');
    row.className = 'quick-launch-row';
    for (const key of ['facebook', 'instagram', 'threads']) {
      const meta = PLATFORM_META[key];
      const a = document.createElement('a');
      a.className = 'btn btn-sm';
      a.href = meta.homeUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `Open ${meta.label}`;
      row.append(a);
    }

    empty.append(p, row);
    openTabsContainer.style.border = '0';
    openTabsContainer.append(empty);
    return;
  }

  openTabsContainer.style.border = '';
  const table = document.createElement('table');
  table.className = 'data-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const col of ['Platform', 'Page Title', 'Tab ID', 'Actions']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = col;
    headRow.append(th);
  }
  thead.append(headRow);

  const tbody = document.createElement('tbody');
  for (const tab of tabs) {
    const tr = document.createElement('tr');

    const thPlat = document.createElement('th');
    thPlat.scope = 'row';
    const badge = document.createElement('span');
    badge.className = 'status-pill';
    badge.dataset.tone = tab.active ? 'live' : 'info';
    badge.textContent = PLATFORM_META[tab.platform]?.label || tab.platform || 'Social';
    thPlat.append(badge);

    const tdTitle = document.createElement('td');
    tdTitle.textContent = tab.title;

    const tdId = document.createElement('td');
    tdId.className = 'tnum';
    tdId.textContent = `#${tab.id}`;

    const tdActions = document.createElement('td');
    const actionWrap = document.createElement('div');
    actionWrap.className = 'stack-item-actions';

    const scanBtn = document.createElement('button');
    scanBtn.type = 'button';
    scanBtn.className = 'btn btn-sm btn-primary';
    scanBtn.textContent = 'Scan';
    scanBtn.addEventListener('click', async () => {
      switchView('inspector');
      inspectorTabSelect.value = String(tab.id);
      await executeTabScan(tab.id);
    });

    const focusBtn = document.createElement('button');
    focusBtn.type = 'button';
    focusBtn.className = 'btn btn-sm';
    focusBtn.textContent = 'Focus';
    focusBtn.addEventListener('click', async () => {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
    });

    actionWrap.append(scanBtn, focusBtn);
    tdActions.append(actionWrap);
    tr.append(thPlat, tdTitle, tdId, tdActions);
    tbody.append(tr);
  }

  table.append(thead, tbody);
  openTabsContainer.append(table);
}

function populateTabSelect(tabs) {
  const prev = inspectorTabSelect.value;
  inspectorTabSelect.replaceChildren();

  if (tabs.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No open Facebook / Instagram / Threads tabs';
    inspectorTabSelect.append(opt);
    runScanBtn.disabled = true;
    topbarScanBtn.disabled = true;
    return;
  }

  runScanBtn.disabled = false;
  topbarScanBtn.disabled = false;
  for (const tab of tabs) {
    const opt = document.createElement('option');
    opt.value = String(tab.id);
    const label = PLATFORM_META[tab.platform]?.shortLabel || 'TAB';
    opt.textContent = `[${label}] ${tab.title}`;
    inspectorTabSelect.append(opt);
  }

  if (tabs.some((t) => String(t.id) === prev)) {
    inspectorTabSelect.value = prev;
  }
}

async function executeTabScan(tabId) {
  runScanBtn.disabled = true;
  runScanBtn.textContent = 'Scanning…';
  try {
    const res = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.SCAN_TAB,
      tabId: Number(tabId),
    });
    if (res?.ok && res.snapshot) {
      currentSnapshot = res.snapshot;
      renderSnapshot();
      await refreshOverviewAndTabs();
      showToast(`Scanned ${res.snapshot.mediaItems.length} media items and ${res.snapshot.postLinks.length} posts.`, {
        tone: 'success',
      });
    } else {
      showToast(res?.error || 'Tab scan failed.', { tone: 'error' });
    }
  } finally {
    runScanBtn.disabled = cachedTabs.length === 0;
    runScanBtn.textContent = 'Scan Tab';
  }
}

function renderSnapshot() {
  inspectorGrid.replaceChildren();
  const hasSnapshot = Boolean(currentSnapshot);
  exportScanJsonBtn.disabled = !hasSnapshot;
  exportScanCsvBtn.disabled = !hasSnapshot;

  if (!currentSnapshot) {
    inspectorStatusText.textContent = 'No tab scanned yet.';
    return;
  }

  const label = PLATFORM_META[currentSnapshot.platform]?.label || currentSnapshot.platform;
  inspectorStatusText.textContent = `${label} · ${currentSnapshot.title} · ${currentSnapshot.mediaItems.length} media · ${currentSnapshot.postLinks.length} posts`;

  const items = [];
  if (currentFilter === 'all' || currentFilter === 'image' || currentFilter === 'video') {
    for (const m of currentSnapshot.mediaItems) {
      if (currentFilter === 'all' || m.kind === currentFilter) {
        items.push({ type: 'media', data: m });
      }
    }
  }
  if (currentFilter === 'all' || currentFilter === 'post') {
    for (const p of currentSnapshot.postLinks) {
      items.push({ type: 'post', data: p });
    }
  }

  if (items.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = 'No items match the current filter.';
    inspectorGrid.append(p);
    return;
  }

  for (const entry of items) {
    const card = document.createElement('article');
    card.className = 'card';

    if (entry.type === 'media') {
      const m = entry.data;
      const previewSrc = m.kind === 'image' ? m.url : m.posterUrl;
      if (previewSrc && previewSrc.startsWith('https://')) {
        const img = document.createElement('img');
        img.src = previewSrc;
        img.alt = m.alt || 'Collected social media preview';
        img.loading = 'lazy';
        card.append(img);
      }

      const head = document.createElement('header');
      head.className = 'card-header-row';
      const title = document.createElement('h3');
      title.className = 'card-title';
      title.textContent = m.kind === 'video' ? 'Video Asset' : 'Image Asset';
      const dimBadge = document.createElement('span');
      dimBadge.className = 'status-pill tnum';
      dimBadge.dataset.tone = 'info';
      dimBadge.textContent = m.width && m.height ? `${m.width}×${m.height}` : m.kind.toUpperCase();
      head.append(title, dimBadge);

      const desc = document.createElement('p');
      desc.className = 'card-sub';
      desc.textContent = m.alt || m.url;

      const footer = document.createElement('footer');

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-sm';
      saveBtn.textContent = 'Save';
      saveBtn.addEventListener('click', async () => {
        const { added } = await saveToLibrary({
          platform: currentSnapshot.platform,
          kind: m.kind,
          title: m.alt || currentSnapshot.title,
          url: m.url,
          previewUrl: previewSrc || '',
        });
        showToast(added ? 'Saved to Library.' : 'Already saved in Library.', {
          tone: added ? 'success' : 'info',
        });
        await renderLibrary();
      });

      const detailBtn = document.createElement('button');
      detailBtn.type = 'button';
      detailBtn.className = 'btn btn-sm';
      detailBtn.textContent = 'Details';
      detailBtn.addEventListener('click', () => {
        const actions = [];
        if (!m.isBlobStream && m.url.startsWith('https://')) {
          const dl = document.createElement('button');
          dl.type = 'button';
          dl.className = 'btn btn-primary';
          dl.textContent = 'Download Media';
          dl.addEventListener('click', async () => {
            const res = await chrome.runtime.sendMessage({
              type: MESSAGE_TYPES.DOWNLOAD_MEDIA,
              url: m.url,
              kind: m.kind,
              platform: currentSnapshot.platform,
            });
            showToast(res?.ok ? 'Download started.' : res?.error || 'Download failed.', {
              tone: res?.ok ? 'success' : 'error',
            });
          });
          const streamCheck = document.createElement('button');
          streamCheck.type = 'button';
          streamCheck.className = 'btn';
          streamCheck.textContent = 'Inspect Stream';
          streamCheck.addEventListener('click', () => {
            detailSheet.close();
            diagUrlInput.value = m.url;
            switchView('settings');
            diagUrlInput.focus();
          });
          actions.push(streamCheck, dl);
        }

        openItemDetailSheet({
          eyebrow: `${label} · ${m.kind.toUpperCase()}`,
          title: m.alt || 'Media Asset',
          previewUrl: previewSrc,
          metadata: [
            { label: 'Dimensions', value: m.width && m.height ? `${m.width} × ${m.height} px` : 'Unknown', tnum: true },
            { label: 'Source Element', value: m.source || m.kind },
            { label: 'URL', value: m.url, mono: true },
          ],
          actions,
        }, detailBtn);
      });

      footer.append(saveBtn, detailBtn);

      if (!m.isBlobStream && m.url.startsWith('https://')) {
        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn btn-sm btn-primary';
        dlBtn.textContent = 'Download';
        dlBtn.addEventListener('click', async () => {
          const res = await chrome.runtime.sendMessage({
            type: MESSAGE_TYPES.DOWNLOAD_MEDIA,
            url: m.url,
            kind: m.kind,
            platform: currentSnapshot.platform,
          });
          showToast(res?.ok ? 'Download started.' : res?.error || 'Download failed.', {
            tone: res?.ok ? 'success' : 'error',
          });
        });
        footer.append(dlBtn);
      }

      card.append(head, desc, footer);
    } else {
      const p = entry.data;
      const head = document.createElement('header');
      head.className = 'card-header-row';
      const title = document.createElement('h3');
      title.className = 'card-title';
      title.textContent = 'Post Link';
      const badge = document.createElement('span');
      badge.className = 'status-pill';
      badge.dataset.tone = 'info';
      badge.textContent = PLATFORM_META[currentSnapshot.platform]?.shortLabel || 'POST';
      head.append(title, badge);

      const desc = document.createElement('p');
      desc.className = 'card-sub';
      desc.textContent = p.snippet;

      const footer = document.createElement('footer');
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-sm';
      saveBtn.textContent = 'Save Post';
      saveBtn.addEventListener('click', async () => {
        const { added } = await saveToLibrary({
          platform: currentSnapshot.platform,
          kind: 'post',
          title: p.snippet.slice(0, 120),
          url: p.url,
        });
        showToast(added ? 'Saved post to Library.' : 'Post already saved.', {
          tone: added ? 'success' : 'info',
        });
        await renderLibrary();
      });

      const openLink = document.createElement('a');
      openLink.className = 'btn btn-sm';
      openLink.href = p.url;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.textContent = 'Open';

      footer.append(saveBtn, openLink);
      card.append(head, desc, footer);
    }

    inspectorGrid.append(card);
  }
}

async function renderLibrary() {
  const items = await getLibraryItems();
  const query = librarySearch.value.trim().toLowerCase();
  const platFilter = libraryPlatformFilter.value;

  const filtered = items.filter((item) => {
    if (platFilter !== 'all' && item.platform !== platFilter) return false;
    if (!query) return true;
    return (
      item.title.toLowerCase().includes(query) ||
      item.url.toLowerCase().includes(query) ||
      item.notes.toLowerCase().includes(query)
    );
  });

  libraryGrid.replaceChildren();

  if (filtered.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted-text';
    empty.textContent = items.length === 0
      ? 'Your library is empty. Scan a social page or click Add Item to bookmark content.'
      : 'No saved items match your search filter.';
    libraryGrid.append(empty);
    return;
  }

  for (const item of filtered) {
    const card = document.createElement('article');
    card.className = 'card';

    if (item.previewUrl && item.previewUrl.startsWith('https://')) {
      const img = document.createElement('img');
      img.src = item.previewUrl;
      img.alt = item.title;
      img.loading = 'lazy';
      card.append(img);
    }

    const head = document.createElement('header');
    head.className = 'card-header-row';
    const title = document.createElement('h3');
    title.className = 'card-title';
    title.textContent = item.title;
    const badge = document.createElement('span');
    badge.className = 'status-pill';
    badge.dataset.tone = 'info';
    badge.textContent = PLATFORM_META[item.platform]?.label || item.platform;
    head.append(title, badge);

    const sub = document.createElement('p');
    sub.className = 'card-sub';
    sub.textContent = item.notes || item.url;

    const footer = document.createElement('footer');

    const inspectBtn = document.createElement('button');
    inspectBtn.type = 'button';
    inspectBtn.className = 'btn btn-sm';
    inspectBtn.textContent = 'Details';
    inspectBtn.addEventListener('click', () => {
      const actions = [];
      if (item.url.startsWith('https://')) {
        const openA = document.createElement('a');
        openA.className = 'btn btn-primary';
        openA.href = item.url;
        openA.target = '_blank';
        openA.rel = 'noopener noreferrer';
        openA.textContent = 'Open Link';
        actions.push(openA);
      }
      openItemDetailSheet({
        eyebrow: `Saved · ${PLATFORM_META[item.platform]?.label || item.platform}`,
        title: item.title,
        previewUrl: item.previewUrl,
        metadata: [
          { label: 'Kind', value: item.kind },
          { label: 'Saved At', value: new Date(item.savedAt).toLocaleString(), tnum: true },
          { label: 'Notes', value: item.notes },
          { label: 'URL', value: item.url, mono: true },
        ],
        actions,
      }, inspectBtn);
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm';
    copyBtn.textContent = 'Copy URL';
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(item.url);
      showToast('Copied URL to clipboard.', { tone: 'success' });
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = 'Remove';
    delBtn.addEventListener('click', async () => {
      await deleteLibraryItem(item.id);
      await renderLibrary();
      await refreshOverviewAndTabs();
      showToast('Removed item from Library.');
    });

    footer.append(inspectBtn, copyBtn, delBtn);
    card.append(head, sub, footer);
    libraryGrid.append(card);
  }
}

function updateComposerStats() {
  const platform = cmpPlatform.value;
  const limit = PLATFORM_META[platform]?.charLimit ?? 500;
  const text = cmpBody.value;
  const { total } = analyzeHashtags(text);

  cmpCharStat.textContent = `${text.length} / ${limit} chars`;
  cmpTagStat.textContent = `${total} hashtags`;

  const parts = platform === 'threads' ? splitIntoThreads(text, 500) : text.trim() ? [text.trim()] : [];
  cmpSplitStat.textContent = platform === 'threads'
    ? `${parts.length} thread ${parts.length === 1 ? 'post' : 'posts'}`
    : text.length > limit
      ? 'Over platform limit'
      : 'Within limit';

  cmpSplitStat.dataset.tone = platform !== 'threads' && text.length > limit ? 'warn' : 'muted';

  threadPreviewList.replaceChildren();
  if (parts.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = 'Start typing to preview post splits.';
    threadPreviewList.append(p);
    return;
  }

  parts.forEach((part, idx) => {
    const item = document.createElement('div');
    item.className = 'stack-item';

    const head = document.createElement('div');
    head.className = 'stack-item-head tnum';
    const label = document.createElement('span');
    label.textContent = `Post ${idx + 1} (${part.length} chars)`;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-sm';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(part);
      showToast(`Copied part ${idx + 1} to clipboard.`, { tone: 'success' });
    });
    head.append(label, copyBtn);

    const body = document.createElement('p');
    body.textContent = part;

    item.append(head, body);
    threadPreviewList.append(item);
  });
}

async function renderTemplatesAndDrafts() {
  const [templates, drafts] = await Promise.all([getTemplates(), getDrafts()]);

  templatesList.replaceChildren();
  for (const tpl of templates) {
    const item = document.createElement('div');
    item.className = 'stack-item';

    const head = document.createElement('div');
    head.className = 'stack-item-head';
    const title = document.createElement('span');
    title.textContent = `${tpl.title} (${PLATFORM_META[tpl.platform]?.shortLabel || tpl.platform})`;
    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'btn btn-sm';
    loadBtn.textContent = 'Load';
    loadBtn.addEventListener('click', () => {
      cmpPlatform.value = tpl.platform;
      cmpTitle.value = tpl.title;
      cmpBody.value = tpl.body;
      updateComposerStats();
      showToast(`Loaded template "${tpl.title}".`);
    });
    head.append(title, loadBtn);

    const body = document.createElement('p');
    body.textContent = tpl.body.slice(0, 120) + (tpl.body.length > 120 ? '…' : '');

    item.append(head, body);
    templatesList.append(item);
  }

  draftsList.replaceChildren();
  if (drafts.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = 'No saved drafts yet.';
    draftsList.append(p);
    return;
  }

  for (const draft of drafts) {
    const item = document.createElement('div');
    item.className = 'stack-item';

    const head = document.createElement('div');
    head.className = 'stack-item-head';
    const title = document.createElement('span');
    title.textContent = `${draft.title} (${PLATFORM_META[draft.platform]?.shortLabel || draft.platform})`;
    head.append(title);

    const p = document.createElement('p');
    p.textContent = draft.body.slice(0, 140) + (draft.body.length > 140 ? '…' : '');

    const actions = document.createElement('div');
    actions.className = 'stack-item-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      cmpPlatform.value = draft.platform;
      cmpTitle.value = draft.title;
      cmpBody.value = draft.body;
      updateComposerStats();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      await deleteDraft(draft.id);
      await renderTemplatesAndDrafts();
      await refreshOverviewAndTabs();
      showToast('Draft deleted.');
    });

    actions.append(editBtn, delBtn);
    item.append(head, p, actions);
    draftsList.append(item);
  }
}

// Event Wiring

for (const btn of navButtons) {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
}

topbarScanBtn.addEventListener('click', async () => {
  const targetId = inspectorTabSelect.value || cachedTabs[0]?.id;
  if (!targetId) {
    showToast('Open a Facebook, Instagram, or Threads tab first.', { tone: 'error' });
    return;
  }
  switchView('inspector');
  inspectorTabSelect.value = String(targetId);
  await executeTabScan(targetId);
});

detailSheetClose.addEventListener('click', () => detailSheet.close());
bmCloseBtn.addEventListener('click', () => addBookmarkDialog.close('cancel'));

overviewRefreshBtn.addEventListener('click', () => {
  void refreshOverviewAndTabs();
});

refreshTabListBtn.addEventListener('click', () => {
  void refreshOverviewAndTabs();
});

scanControlsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!inspectorTabSelect.value) return;
  await executeTabScan(inspectorTabSelect.value);
});

for (const tab of filterTabs) {
  tab.addEventListener('click', () => {
    currentFilter = tab.dataset.filter || 'all';
    for (const t of filterTabs) {
      t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
      t.tabIndex = t === tab ? 0 : -1;
    }
    renderSnapshot();
  });
}

exportScanJsonBtn.addEventListener('click', () => {
  if (!currentSnapshot) return;
  downloadTextFile(
    `socialdeck-scan-${currentSnapshot.platform}-${Date.now()}.json`,
    JSON.stringify(currentSnapshot, null, 2),
    'application/json',
  );
});

exportScanCsvBtn.addEventListener('click', () => {
  if (!currentSnapshot) return;
  const rows = [['type', 'platform', 'title_or_alt', 'url']];
  for (const m of currentSnapshot.mediaItems) {
    rows.push([m.kind, currentSnapshot.platform, m.alt || '', m.url]);
  }
  for (const p of currentSnapshot.postLinks) {
    rows.push(['post', currentSnapshot.platform, p.snippet || '', p.url]);
  }
  const csv = rows
    .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  downloadTextFile(`socialdeck-scan-${currentSnapshot.platform}-${Date.now()}.csv`, csv, 'text/csv');
});

librarySearch.addEventListener('input', () => {
  void renderLibrary();
});

libraryPlatformFilter.addEventListener('change', () => {
  void renderLibrary();
});

openAddBookmarkBtn.addEventListener('click', () => {
  openSheetDialog(addBookmarkDialog, openAddBookmarkBtn);
});

addBookmarkDialog.addEventListener('close', async () => {
  if (addBookmarkDialog.returnValue !== 'confirm') return;
  const title = document.getElementById('bm-title').value.trim();
  const url = document.getElementById('bm-url').value.trim();
  const platform = document.getElementById('bm-platform').value;
  const notes = document.getElementById('bm-notes').value.trim();

  if (!title || !url) return;
  const { added } = await saveToLibrary({ platform, kind: 'bookmark', title, url, notes });
  addBookmarkForm.reset();
  await renderLibrary();
  await refreshOverviewAndTabs();
  showToast(added ? 'Bookmark added to Library.' : 'URL already exists in Library.', {
    tone: added ? 'success' : 'info',
  });
});

exportLibraryBtn.addEventListener('click', async () => {
  const items = await getLibraryItems();
  downloadTextFile(`socialdeck-library-${Date.now()}.json`, JSON.stringify(items, null, 2));
});

importLibraryInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!Array.isArray(parsed)) throw new Error('Expected an array of library items.');
    const existing = await getLibraryItems();
    const existingUrls = new Set(existing.map((i) => i.url));
    const merged = [...existing];
    for (const item of parsed) {
      if (item && typeof item.url === 'string' && !existingUrls.has(item.url)) {
        merged.push({
          id: item.id || crypto.randomUUID(),
          platform: item.platform || 'unknown',
          kind: item.kind || 'bookmark',
          title: String(item.title || 'Imported item').slice(0, 180),
          url: item.url,
          previewUrl: typeof item.previewUrl === 'string' ? item.previewUrl : '',
          notes: String(item.notes || '').slice(0, 500),
          tags: Array.isArray(item.tags) ? item.tags : [],
          savedAt: item.savedAt || new Date().toISOString(),
        });
      }
    }
    await replaceLibraryItems(merged);
    await renderLibrary();
    await refreshOverviewAndTabs();
    showToast('Imported library items.', { tone: 'success' });
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Invalid JSON file.', { tone: 'error' });
  } finally {
    importLibraryInput.value = '';
  }
});

cmpPlatform.addEventListener('change', updateComposerStats);
cmpBody.addEventListener('input', updateComposerStats);

composerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!cmpBody.value.trim()) {
    showToast('Enter post content before saving.', { tone: 'error' });
    return;
  }
  await saveDraft({
    title: cmpTitle.value.trim() || 'Untitled Draft',
    platform: cmpPlatform.value,
    body: cmpBody.value,
  });
  await renderTemplatesAndDrafts();
  await refreshOverviewAndTabs();
  showToast('Draft saved locally.', { tone: 'success' });
});

cmpSaveTemplateBtn.addEventListener('click', async () => {
  if (!cmpBody.value.trim()) return;
  await saveTemplate({
    title: cmpTitle.value.trim() || 'Custom Template',
    platform: cmpPlatform.value,
    body: cmpBody.value,
  });
  await renderTemplatesAndDrafts();
  showToast('Saved as reusable template.', { tone: 'success' });
});

cmpCopyAllBtn.addEventListener('click', async () => {
  if (!cmpBody.value) return;
  await navigator.clipboard.writeText(cmpBody.value);
  showToast('Copied full post text.', { tone: 'success' });
});

cmpClearBtn.addEventListener('click', () => {
  cmpTitle.value = '';
  cmpBody.value = '';
  updateComposerStats();
});

diagForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const url = diagUrlInput.value.trim();
  diagOutput.textContent = 'Inspecting headers…';
  const res = await chrome.runtime.sendMessage({
    type: MESSAGE_TYPES.INSPECT_URL_HEADERS,
    url,
    method: 'HEAD',
  });
  if (res?.ok) {
    diagOutput.textContent = JSON.stringify(
      { statusCode: res.statusCode, url: res.url, headers: res.headers },
      null,
      2,
    );
  } else {
    diagOutput.textContent = res?.error || 'Request blocked or failed.';
  }
});

diagStreamBtn.addEventListener('click', async () => {
  const url = diagUrlInput.value.trim();
  if (!url) return;
  diagOutput.textContent = 'Running pull-based chunked stream…';
  try {
    const result = await runStreamDiagnostic(url, { method: 'GET' });
    diagOutput.textContent = JSON.stringify(
      {
        statusCode: result.statusCode,
        totalBytes: formatBytes(result.totalBytes),
        rawBytes: result.totalBytes,
        chunksReceived: result.chunkCount,
        headers: result.headers,
      },
      null,
      2,
    );
  } catch (err) {
    diagOutput.textContent = err instanceof Error ? err.message : 'Stream failed.';
  }
});

exportAllDataBtn.addEventListener('click', async () => {
  const dump = await exportAllExtensionData();
  downloadTextFile(`socialdeck-backup-${Date.now()}.json`, JSON.stringify(dump, null, 2));
});

openClearDataBtn.addEventListener('click', () => {
  clearDataDialog.showModal();
});

clearDataDialog.addEventListener('close', async () => {
  if (clearDataDialog.returnValue !== 'confirm') return;
  await clearAllExtensionData();
  currentSnapshot = null;
  renderSnapshot();
  await renderLibrary();
  await renderTemplatesAndDrafts();
  await refreshOverviewAndTabs();
  showToast('All local extension data cleared.', { tone: 'success' });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[STORAGE_KEYS.LIBRARY]) void renderLibrary();
  if (changes[STORAGE_KEYS.DRAFTS] || changes[STORAGE_KEYS.TEMPLATES]) void renderTemplatesAndDrafts();
  if (changes[STORAGE_KEYS.LAST_SCAN]) {
    currentSnapshot = changes[STORAGE_KEYS.LAST_SCAN].newValue ?? null;
    renderSnapshot();
  }
  void refreshOverviewAndTabs();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    void refreshOverviewAndTabs();
  }
});

chrome.tabs.onRemoved.addListener(() => {
  void refreshOverviewAndTabs();
});

document.addEventListener('DOMContentLoaded', async () => {
  versionEl.textContent = `v${chrome.runtime.getManifest().version} · Local only`;
  initTabs(document.getElementById('inspector-filters'));
  updateComposerStats();
  currentSnapshot = await getLastScanSnapshot();
  renderSnapshot();
  await Promise.all([
    refreshOverviewAndTabs(),
    renderLibrary(),
    renderTemplatesAndDrafts(),
  ]);
});
