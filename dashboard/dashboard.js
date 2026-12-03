import { renderToolsMenu } from '../shared/tools-menu.js';
import { MESSAGE_TYPES, STORAGE_KEYS } from '../background/config.js';
import { renderDayStrip } from '../shared/day-strip.js';
import {
  analyzeHashtags,
  formatBytes,
  PLATFORM_META,
  splitIntoThreads,
} from '../shared/platform-utils.js';
import {
  canDownload,
  downloadMedia,
  filterSnapshot,
  launchTiles,
  mediaTile,
  postCard,
  previewOf,
  saveMedia,
  savePost,
} from '../shared/media-grid.js';
import { openSheetDialog } from '../shared/sheet.js';
import {
  clearAllExtensionData,
  deleteDraft,
  deleteLibraryItem,
  deleteTemplate,
  downloadTextFile,
  exportAllExtensionData,
  getDrafts,
  getLastScanSnapshot,
  getLibraryItems,
  getPreferences,
  getScanHistory,
  getTemplates,
  replaceLibraryItems,
  saveDraft,
  saveTemplate,
  saveToLibrary,
  setPreferences,
  updateDraft,
} from '../shared/storage-service.js';
import { runStreamDiagnostic } from '../shared/stream-client.js';
import { initTabs } from '../shared/tabs.js';
import { showToast } from '../shared/toast.js';
import {
  button,
  icon,
  initTheme,
  openAndScan,
  platformMark,
  relativeTime,
  scanTab,
  withBusy,
} from '../shared/ui.js';

const PLATFORM_ORDER = ['instagram', 'facebook', 'threads'];
const VIEWS = ['overview', 'inspector', 'tools', 'library', 'composer', 'settings'];

const navButtons = [...document.querySelectorAll('.nav-btn')];
const viewSections = [...document.querySelectorAll('.view-section')];
const mainContent = document.getElementById('main-content');
const versionEl = document.getElementById('dash-version');
const rulesBadge = document.getElementById('rules-badge');

// Topbar controls
const topbarLiveStatus = document.getElementById('topbar-live-status');
const topbarScanBtn = document.getElementById('topbar-scan-btn');
const deepToggle = document.getElementById('deep-toggle');
const heroGreeting = document.getElementById('hero-greeting');
const overviewLaunch = document.getElementById('overview-launch');
const overviewUrlForm = document.getElementById('overview-url-form');
const overviewUrlInput = document.getElementById('overview-url-input');
const overviewUrlBtn = document.getElementById('overview-url-btn');
const recentScans = document.getElementById('recent-scans');
const inspectorUrlForm = document.getElementById('inspector-url-form');
const inspectorUrlInput = document.getElementById('inspector-url-input');
const inspectorUrlBtn = document.getElementById('inspector-url-btn');
const saveAllBtn = document.getElementById('save-all-btn');
const downloadAllBtn = document.getElementById('download-all-btn');
const cmpSaveBtn = document.getElementById('cmp-save-btn');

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
let editingDraftId = null;
let refreshTimer = null;

function switchView(viewName, { updateHash = true } = {}) {
  // "tools/<tool id>" opens Account Tools on that tool.
  const [view, toolId] = String(viewName).split('/');
  viewName = view;
  if (toolId) document.dispatchEvent(new CustomEvent('socialdeck:open-tool', { detail: toolId }));
  if (!VIEWS.includes(viewName)) viewName = 'overview';
  if (updateHash && location.hash !== `#${viewName}`) history.replaceState(null, '', `#${viewName}`);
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
  mainContent.scrollTop = 0;
  window.scrollTo(0, 0);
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
    mediaCount: scanHistory.reduce((sum, scan) => sum + (scan.mediaCount || 0), 0),
  });
  renderRecentScans(scanHistory);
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

  const hour = new Date().getHours();
  heroGreeting.textContent = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  stripDateLabel.textContent = new Date().toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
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
  rulesBadge.textContent = rulesActive ? 'Active' : 'Inactive';
}

function renderTopbarStatus(connectedCount, tabs) {
  topbarLiveStatus.replaceChildren();
  const pill = document.createElement('span');
  pill.className = 'status-pill tnum';

  if (tabs.length > 0) {
    pill.dataset.tone = 'live';
    const dot = document.createElement('span');
    dot.className = 'live-dot is-pulsing';
    dot.setAttribute('aria-hidden', 'true');
    pill.append(dot, document.createTextNode(`${tabs.length} social ${tabs.length === 1 ? 'tab' : 'tabs'} open`));
  } else {
    pill.dataset.tone = 'muted';
    pill.textContent = 'No social tabs open';
  }

  const accounts = document.createElement('span');
  accounts.className = 'status-pill tnum';
  accounts.dataset.tone = connectedCount > 0 ? 'ok' : 'muted';
  accounts.textContent = `${connectedCount} / 3 signed in`;

  topbarLiveStatus.append(pill, accounts);
  topbarScanBtn.replaceChildren(icon('scan', 15), document.createTextNode(tabs.length > 0 ? 'Scan a page' : 'Open & scan'));
}

/** Runs an open-and-scan request and shows the result in the Inspector. */
async function launchAndShow(request) {
  const res = await openAndScan({ ...request, deep: deepToggle.checked, focus: false });
  if (res?.ok && res.snapshot) {
    currentSnapshot = res.snapshot;
    switchView('inspector');
    renderSnapshot();
    showToast(`Scanned ${res.snapshot.mediaItems.length} media items and ${res.snapshot.postLinks.length} posts.`, {
      tone: 'success',
    });
  } else {
    showToast(res?.error || 'Could not open and scan that page.', { tone: 'error' });
  }
  await refreshOverviewAndTabs();
  return res;
}

function renderSessions(sessions) {
  overviewSessions.replaceChildren();
  for (const key of PLATFORM_ORDER) {
    const info = sessions[key];
    if (!info) continue;

    const card = document.createElement('article');
    card.className = 'platform-card';
    card.dataset.platform = key;

    const top = document.createElement('div');
    top.className = 'platform-card-top';

    const text = document.createElement('div');
    text.className = 'platform-card-info';
    const title = document.createElement('h3');
    title.className = 'platform-card-title';
    title.textContent = info.label;
    const sub = document.createElement('p');
    sub.className = 'platform-card-sub tnum';
    sub.textContent = info.connected
      ? info.accountId ? `Account ${info.accountId}` : 'Signed in'
      : 'Not signed in';
    text.append(title, sub);

    const badge = document.createElement('span');
    badge.className = 'status-pill';
    badge.dataset.tone = info.connected ? 'ok' : 'muted';
    if (info.connected) {
      const dot = document.createElement('span');
      dot.className = 'live-dot';
      badge.append(dot, document.createTextNode('Signed in'));
    } else {
      badge.textContent = 'Signed out';
    }

    top.append(platformMark(key, 42), text, badge);

    const actions = document.createElement('div');
    actions.className = 'platform-card-actions';

    const scanBtn = button('Open & scan', { icon: 'scan', variant: 'btn-sm btn-primary' });
    scanBtn.addEventListener('click', () => withBusy(scanBtn, 'Working…', () => launchAndShow({ platform: key })));

    const openBtn = button('Open', { icon: 'open', variant: 'btn-sm' });
    openBtn.addEventListener('click', () => {
      void openAndScan({ platform: key, scan: false });
    });

    actions.append(scanBtn, openBtn);
    card.append(top, actions);
    overviewSessions.append(card);
  }
}

const svgIcon = (paths) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
};
const TILE_ICONS = {
  bookmark: ['m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z'],
  pen: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'm21 21-4.3-4.3'],
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'm21 15-5-5L5 21', 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M22 21v-2a4 4 0 0 0-3-3.9', 'M16 3.1a4 4 0 0 1 0 7.8'],
  chart: ['M3 3v18h18', 'm7 15 4-5 4 3 5-7'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
};

const QUICK_ACTIONS = [
  { label: 'Unfollow non-followers', icon: 'users', tone: 'blue', view: 'tools', tool: 'ig-unfollow-non-followers' },
  { label: 'Follower tracker', icon: 'chart', tone: 'green', view: 'tools', tool: 'ig-tracker' },
  { label: 'Download profile media', icon: 'download', tone: 'teal', view: 'tools', tool: 'ig-download' },
  { label: 'Write a post', icon: 'pen', tone: 'amber', view: 'composer' },
  { label: 'Saved library', icon: 'bookmark', tone: 'violet', view: 'library' },
  { label: 'Scan results', icon: 'search', tone: 'coral', view: 'inspector' },
];

function renderQuickActions() {
  const host = document.getElementById('quick-actions');
  host.replaceChildren();
  for (const action of QUICK_ACTIONS) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'quick-tile';
    tile.dataset.tone = action.tone;
    const mark = document.createElement('span');
    mark.className = 'tile-icon';
    mark.append(svgIcon(TILE_ICONS[action.icon]));
    const label = document.createElement('span');
    label.textContent = action.label;
    tile.append(mark, label);
    tile.addEventListener('click', async () => {
      switchView(action.view);
      if (!action.tool) return;
      // The catalogue lists one platform at a time: these shortcuts are Instagram tools.
      const tab = document.getElementById('tools-tab-instagram');
      if (tab.getAttribute('aria-selected') !== 'true') tab.click();
      for (let attempt = 0; attempt < 20; attempt++) {
        const item = document.querySelector(`.tool-item[data-tool="${action.tool}"]`);
        if (item) {
          item.click();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
    host.append(tile);
  }
}

function renderWorkspaceSummary({ libraryCount, draftsCount, scansCount, mediaCount }) {
  overviewSummary.replaceChildren();
  const rows = [
    { label: 'Saved items', value: libraryCount, view: 'library', tag: 'Library', icon: 'bookmark', tone: 'violet', hint: 'Links and media you kept' },
    { label: 'Drafts', value: draftsCount, view: 'composer', tag: 'Composer', icon: 'pen', tone: 'amber', hint: 'Posts in progress' },
    { label: 'Scans', value: scansCount, view: 'inspector', tag: 'Inspector', icon: 'search', tone: 'green', hint: 'Pages collected so far' },
    { label: 'Media found', value: mediaCount, view: 'inspector', tag: 'Media', icon: 'image', tone: 'blue', hint: 'Photos and videos across scans' },
  ];

  for (const r of rows) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'stat-card';
    cell.dataset.tone = r.tone;
    cell.addEventListener('click', () => switchView(r.view));
    const top = document.createElement('span');
    top.className = 'stat-top';
    const mark = document.createElement('span');
    mark.className = 'tile-icon';
    mark.append(svgIcon(TILE_ICONS[r.icon]));
    const tag = document.createElement('span');
    tag.className = 'stat-tag';
    tag.textContent = r.tag;
    top.append(mark, tag);
    const hint = document.createElement('span');
    hint.className = 'stat-hint';
    hint.textContent = r.hint;
    const dd = document.createElement('dd');
    dd.className = 'tnum';
    dd.textContent = String(r.value);
    const dt = document.createElement('dt');
    dt.textContent = r.label;
    cell.append(top, dd, dt, hint);
    overviewSummary.append(cell);
  }
}

function renderRecentScans(history) {
  recentScans.replaceChildren();
  if (history.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = 'Your scans will show up here.';
    recentScans.append(p);
    return;
  }
  for (const scan of history.slice(0, 4)) {
    const row = document.createElement('div');
    row.className = 'recent-row';
    const text = document.createElement('div');
    text.className = 'recent-text';
    const title = document.createElement('strong');
    title.textContent = scan.title || scan.url;
    const meta = document.createElement('span');
    meta.className = 'tnum';
    meta.textContent = `${scan.mediaCount} media · ${scan.postCount} posts · ${relativeTime(scan.scannedAt)}`;
    text.append(title, meta);
    const again = button('Rescan', { icon: 'refresh', variant: 'btn-sm btn-ghost' });
    again.addEventListener('click', () => withBusy(again, 'Working…', () => launchAndShow({ url: scan.url })));
    row.append(platformMark(scan.platform, 30), text, again);
    recentScans.append(row);
  }
}

function renderOpenTabs(tabs) {
  openTabsCount.textContent = `${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`;
  openTabsContainer.replaceChildren();

  if (tabs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const art = document.createElement('span');
    art.className = 'empty-art';
    art.append(icon('open', 24));
    const h = document.createElement('h3');
    h.textContent = 'No social tabs open';
    const p = document.createElement('p');
    p.textContent = 'Pick a site and SocialDeck opens it in a new tab and scans it for you.';
    empty.append(art, h, p, launchTiles((platform) => launchAndShow({ platform })));
    openTabsContainer.append(empty);
    return;
  }

  for (const tab of tabs) {
    const row = document.createElement('div');
    row.className = 'tab-row';

    const text = document.createElement('div');
    text.className = 'recent-text';
    const title = document.createElement('strong');
    title.textContent = tab.title;
    const url = document.createElement('span');
    url.textContent = tab.url.replace(/^https:\/\/(www\.)?/, '');
    text.append(title, url);

    const actions = document.createElement('div');
    actions.className = 'tab-row-actions';

    const scanBtn = button('Scan', { icon: 'scan', variant: 'btn-sm btn-primary' });
    scanBtn.addEventListener('click', async () => {
      inspectorTabSelect.value = String(tab.id);
      await withBusy(scanBtn, 'Scanning…', () => executeTabScan(tab.id));
    });

    const focusBtn = button('Go to tab', { icon: 'open', variant: 'btn-sm' });
    focusBtn.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: MESSAGE_TYPES.FOCUS_TAB, tabId: tab.id });
    });

    actions.append(scanBtn, focusBtn);
    row.append(platformMark(tab.platform, 32), text, actions);
    openTabsContainer.append(row);
  }
}

function populateTabSelect(tabs) {
  const prev = inspectorTabSelect.value;
  inspectorTabSelect.replaceChildren();

  if (tabs.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No social tabs open. Use "Open & scan" below';
    inspectorTabSelect.append(opt);
    runScanBtn.disabled = true;
    return;
  }

  runScanBtn.disabled = false;
  for (const tab of tabs) {
    const opt = document.createElement('option');
    opt.value = String(tab.id);
    const label = PLATFORM_META[tab.platform]?.label || 'Tab';
    opt.textContent = `${label} · ${tab.title}`;
    inspectorTabSelect.append(opt);
  }

  if (tabs.some((t) => String(t.id) === prev)) {
    inspectorTabSelect.value = prev;
  } else {
    // Default to the social tab the user looked at last.
    const recent = [...tabs].sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
    inspectorTabSelect.value = String(recent.id);
  }
}

async function executeTabScan(tabId) {
  const res = await scanTab(Number(tabId), { deep: deepToggle.checked });
  if (res?.ok && res.snapshot) {
    currentSnapshot = res.snapshot;
    switchView('inspector');
    renderSnapshot();
    showToast(`Scanned ${res.snapshot.mediaItems.length} media items and ${res.snapshot.postLinks.length} posts.`, {
      tone: 'success',
    });
  } else {
    showToast(res?.error || 'Tab scan failed.', { tone: 'error' });
  }
  await refreshOverviewAndTabs();
  return res;
}

function openMediaDetails(m, trigger) {
  const snapshot = currentSnapshot;
  const label = PLATFORM_META[snapshot.platform]?.label || snapshot.platform;
  const actions = [];

  const save = button('Save to Library', { icon: 'bookmark' });
  save.addEventListener('click', async () => {
    const added = await saveMedia(m, snapshot, { silent: true });
    save.querySelector('span').textContent = added ? 'Saved' : 'Already saved';
    save.disabled = true;
  });
  actions.push(save);

  if (m.postUrl) {
    const open = document.createElement('a');
    open.className = 'btn';
    open.href = m.postUrl;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.append(icon('open', 14), document.createTextNode('Open post'));
    actions.push(open);
  }
  if (canDownload(m)) {
    const dl = button('Download', { icon: 'download', variant: 'btn-primary' });
    dl.addEventListener('click', async () => {
      const ok = await downloadMedia(m, snapshot.platform, { silent: true });
      dl.querySelector('span').textContent = ok ? 'Download started' : 'Download failed';
    });
    actions.push(dl);
  }

  openItemDetailSheet({
    eyebrow: `${label} · ${m.kind}`,
    title: m.alt || (m.kind === 'video' ? 'Video' : 'Image'),
    previewUrl: previewOf(m),
    metadata: [
      { label: 'Size', value: m.width && m.height ? `${m.width} × ${m.height} px` : 'Unknown', tnum: true },
      { label: 'Post', value: m.postUrl || '', mono: true },
      { label: 'File URL', value: m.url, mono: true },
    ],
    actions,
  }, trigger);
}

function renderSnapshot() {
  inspectorGrid.replaceChildren();
  const hasSnapshot = Boolean(currentSnapshot);
  exportScanJsonBtn.disabled = !hasSnapshot;
  exportScanCsvBtn.disabled = !hasSnapshot;
  saveAllBtn.disabled = !hasSnapshot;
  downloadAllBtn.disabled = !currentSnapshot?.mediaItems?.some(canDownload);

  const counts = {
    all: (currentSnapshot?.mediaItems?.length ?? 0) + (currentSnapshot?.postLinks?.length ?? 0),
    image: currentSnapshot?.mediaItems?.filter((m) => m.kind === 'image').length ?? 0,
    video: currentSnapshot?.mediaItems?.filter((m) => m.kind === 'video').length ?? 0,
    post: currentSnapshot?.postLinks?.length ?? 0,
  };
  for (const tab of filterTabs) {
    const base = tab.dataset.label || (tab.dataset.label = tab.textContent.trim());
    tab.textContent = hasSnapshot ? `${base} ${counts[tab.dataset.filter] ?? 0}` : base;
  }

  if (!currentSnapshot) {
    inspectorStatusText.textContent = '';
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const art = document.createElement('span');
    art.className = 'empty-art';
    art.append(icon('scan', 24));
    const h = document.createElement('h3');
    h.textContent = 'Nothing scanned yet';
    const p = document.createElement('p');
    p.textContent = 'Choose an open tab above, or pick a site and SocialDeck opens it and scans it for you.';
    empty.append(art, h, p, launchTiles((platform) => launchAndShow({ platform })));
    inspectorGrid.append(empty);
    return;
  }

  const label = PLATFORM_META[currentSnapshot.platform]?.label || currentSnapshot.platform;
  inspectorStatusText.textContent = `${label} · ${currentSnapshot.title} · ${relativeTime(currentSnapshot.scannedAt)}`;

  const items = filterSnapshot(currentSnapshot, currentFilter);
  if (items.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = counts.all === 0
      ? 'Nothing was found on that page. Scroll it a little, or turn on Deep scan, then scan again.'
      : 'No items match this filter.';
    inspectorGrid.append(p);
    return;
  }

  for (const entry of items) {
    inspectorGrid.append(
      entry.type === 'media'
        ? mediaTile(entry.data, currentSnapshot, { onDetails: openMediaDetails })
        : postCard(entry.data, currentSnapshot),
    );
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
      ? 'Your library is empty. Scan a page and press Save on anything you want to keep, or use Add Item.'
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
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove());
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
  if (templates.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = 'No templates yet. Write a post and press Save Template.';
    templatesList.append(p);
  }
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
      setEditingDraft(null);
      updateComposerStats();
      showToast(`Loaded template "${tpl.title}".`);
    });
    const tplActions = document.createElement('div');
    tplActions.className = 'tab-row-actions';
    const delTplBtn = button('', { icon: 'trash', variant: 'btn-sm btn-icon btn-ghost', title: `Delete template ${tpl.title}` });
    delTplBtn.addEventListener('click', async () => {
      await deleteTemplate(tpl.id);
      await renderTemplatesAndDrafts();
      showToast('Template deleted.');
    });
    tplActions.append(loadBtn, delTplBtn);
    head.append(title, tplActions);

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
      setEditingDraft(draft.id);
      updateComposerStats();
      cmpBody.focus();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      await deleteDraft(draft.id);
      if (editingDraftId === draft.id) setEditingDraft(null);
      await renderTemplatesAndDrafts();
      await refreshOverviewAndTabs();
      showToast('Draft deleted.');
    });

    actions.append(editBtn, delBtn);
    item.append(head, p, actions);
    draftsList.append(item);
  }
}

function setEditingDraft(id) {
  editingDraftId = id;
  cmpSaveBtn.textContent = id ? 'Update draft' : 'Save draft';
}

/** Coalesces bursts of tab/storage events into one refresh. */
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void refreshOverviewAndTabs();
  }, 250);
}

function wireUrlForm(form, input, submitBtn) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) {
      input.focus();
      return;
    }
    const res = await withBusy(submitBtn, 'Opening…', () => launchAndShow({ url: value }));
    if (res?.ok) input.value = '';
  });
}

// Event Wiring

for (const btn of navButtons) {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
}

renderQuickActions();
document.getElementById('hero-scan-btn').addEventListener('click', () => topbarScanBtn.click());
for (const el of document.querySelectorAll('[data-goto]')) {
  el.addEventListener('click', () => switchView(el.dataset.goto));
}

topbarScanBtn.addEventListener('click', async () => {
  const targetId = inspectorTabSelect.value || cachedTabs[0]?.id;
  if (!targetId) {
    // Nothing to scan yet: open the site the user scanned last (Instagram by default).
    const [last] = await getScanHistory();
    const platform = PLATFORM_META[last?.platform] ? last.platform : 'instagram';
    await withBusy(topbarScanBtn, 'Opening…', () => launchAndShow({ platform }));
    return;
  }
  inspectorTabSelect.value = String(targetId);
  await withBusy(topbarScanBtn, 'Scanning…', () => executeTabScan(targetId));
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
  await withBusy(runScanBtn, 'Scanning…', () => executeTabScan(inspectorTabSelect.value));
  runScanBtn.disabled = cachedTabs.length === 0;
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
  const payload = {
    title: cmpTitle.value.trim() || 'Untitled Draft',
    platform: cmpPlatform.value,
    body: cmpBody.value,
  };
  const wasEditing = Boolean(editingDraftId);
  const { entry } = wasEditing ? await updateDraft(editingDraftId, payload) : await saveDraft(payload);
  setEditingDraft(entry.id);
  await renderTemplatesAndDrafts();
  showToast(wasEditing ? 'Draft updated.' : 'Draft saved locally.', { tone: 'success' });
});

cmpSaveTemplateBtn.addEventListener('click', async () => {
  if (!cmpBody.value.trim()) {
    showToast('Write something first, then save it as a template.', { tone: 'error' });
    return;
  }
  await saveTemplate({
    title: cmpTitle.value.trim() || 'Custom Template',
    platform: cmpPlatform.value,
    body: cmpBody.value,
  });
  await renderTemplatesAndDrafts();
  showToast('Saved as reusable template.', { tone: 'success' });
});

cmpCopyAllBtn.addEventListener('click', async () => {
  if (!cmpBody.value) {
    showToast('Nothing to copy yet.');
    return;
  }
  await navigator.clipboard.writeText(cmpBody.value);
  showToast('Copied full post text.', { tone: 'success' });
});

cmpClearBtn.addEventListener('click', () => {
  cmpTitle.value = '';
  cmpBody.value = '';
  setEditingDraft(null);
  updateComposerStats();
});

diagForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const url = diagUrlInput.value.trim();
  diagOutput.textContent = 'Inspecting headers…';
  let res;
  try {
    res = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.INSPECT_URL_HEADERS,
      url,
      method: 'HEAD',
    });
  } catch (err) {
    res = { ok: false, error: err instanceof Error ? err.message : 'Request failed.' };
  }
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
  if (!url) {
    diagUrlInput.focus();
    showToast('Enter a URL to test first.', { tone: 'error' });
    return;
  }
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
    const next = changes[STORAGE_KEYS.LAST_SCAN].newValue ?? null;
    if (next?.scannedAt !== currentSnapshot?.scannedAt) {
      currentSnapshot = next;
      renderSnapshot();
    }
  }
  scheduleRefresh();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.title || changeInfo.status === 'complete') scheduleRefresh();
});

chrome.tabs.onRemoved.addListener(scheduleRefresh);
chrome.tabs.onActivated.addListener(scheduleRefresh);
window.addEventListener('hashchange', () => switchView(location.hash.slice(1), { updateHash: false }));

wireUrlForm(overviewUrlForm, overviewUrlInput, overviewUrlBtn);
wireUrlForm(inspectorUrlForm, inspectorUrlInput, inspectorUrlBtn);

deepToggle.addEventListener('change', () => {
  void setPreferences({ deepScan: deepToggle.checked });
});

saveAllBtn.addEventListener('click', async () => {
  if (!currentSnapshot) return;
  const snapshot = currentSnapshot;
  const added = await withBusy(saveAllBtn, 'Saving…', async () => {
    let count = 0;
    for (const entry of filterSnapshot(snapshot, currentFilter)) {
      const saved = entry.type === 'media'
        ? await saveMedia(entry.data, snapshot, { silent: true })
        : await savePost(entry.data, snapshot, { silent: true });
      if (saved) count += 1;
    }
    return count;
  });
  showToast(added ? `Saved ${added} items to Library.` : 'Everything shown is already in your Library.', {
    tone: added ? 'success' : 'info',
  });
});

downloadAllBtn.addEventListener('click', async () => {
  if (!currentSnapshot) return;
  const snapshot = currentSnapshot;
  const targets = filterSnapshot(snapshot, currentFilter)
    .filter((entry) => entry.type === 'media' && canDownload(entry.data));
  const started = await withBusy(downloadAllBtn, 'Starting…', async () => {
    let count = 0;
    for (const entry of targets) {
      if (await downloadMedia(entry.data, snapshot.platform, { silent: true })) count += 1;
    }
    return count;
  });
  showToast(started ? `Started ${started} downloads.` : 'Nothing shown can be downloaded directly.', {
    tone: started ? 'success' : 'info',
  });
});

document.addEventListener('DOMContentLoaded', async () => {
  versionEl.textContent = `v${chrome.runtime.getManifest().version} · Local only`;
  void initTheme(document.getElementById('theme-btn'));
  overviewRefreshBtn.append(icon('refresh', 16));
  overviewLaunch.append(launchTiles((platform) => launchAndShow({ platform })));
  deepToggle.checked = Boolean((await getPreferences()).deepScan);
  switchView(location.hash.slice(1) || 'overview', { updateHash: false });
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

// Clearing removes scan results only; saved library items are kept.
document.getElementById('inspector-clear-btn').addEventListener('click', async () => {
  await chrome.storage.local.remove(STORAGE_KEYS.LAST_SCAN);
  location.reload();
});
document.getElementById('recent-clear-btn').addEventListener('click', async () => {
  if (!confirm('Clear the scan history and the current scan results? Saved library items are kept.')) return;
  await chrome.storage.local.remove([STORAGE_KEYS.LAST_SCAN, STORAGE_KEYS.SCAN_HISTORY]);
  location.reload();
});

renderToolsMenu(document.getElementById('overview-tools-menu'), (toolId) => switchView(`tools/${toolId}`));
