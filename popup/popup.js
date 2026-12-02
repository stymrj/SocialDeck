import { MESSAGE_TYPES } from '../background/config.js';
import { detectPlatformFromUrl, PLATFORM_META } from '../shared/platform-utils.js';

const versionBadge = document.getElementById('version-badge');
const sessionList = document.getElementById('session-list');
const activeTabPill = document.getElementById('active-tab-pill');
const activeTabInfo = document.getElementById('active-tab-info');
const refreshBtn = document.getElementById('refresh-btn');
const scanTabBtn = document.getElementById('scan-tab-btn');
const openSidepanelBtn = document.getElementById('open-sidepanel-btn');
const openDashboardBtn = document.getElementById('open-dashboard-btn');

let activeTabState = null;

async function loadState() {
  versionBadge.textContent = `v${chrome.runtime.getManifest().version}`;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabState = tab ?? null;
  renderActiveTab(activeTabState);

  const response = await chrome.runtime.sendMessage({
    type: MESSAGE_TYPES.GET_SESSION_STATUS,
  });

  if (response?.ok) {
    renderSessions(response.sessions);
  } else {
    renderSessionError(response?.error || 'Unable to inspect sessions.');
  }
}

function renderSessions(sessions) {
  sessionList.replaceChildren();
  const order = ['facebook', 'instagram', 'threads'];

  for (const key of order) {
    const info = sessions[key];
    if (!info) continue;

    const li = document.createElement('li');
    li.className = 'session-row';

    const meta = document.createElement('div');
    meta.className = 'session-meta';

    const name = document.createElement('span');
    name.className = 'session-name';
    name.textContent = info.label;

    const sub = document.createElement('span');
    sub.className = 'session-id tnum';
    sub.textContent = info.connected
      ? info.accountId ? `ID ${info.accountId}` : 'Active browser session'
      : 'Signed out';

    meta.append(name, sub);

    const actions = document.createElement('div');
    actions.className = 'session-actions';

    const statusBadge = document.createElement('span');
    statusBadge.className = 'status-pill';
    statusBadge.dataset.tone = info.connected ? 'ok' : 'muted';
    statusBadge.textContent = info.connected ? '✓ Connected' : '○ Signed out';

    const openLink = document.createElement('a');
    openLink.className = 'btn btn-sm';
    openLink.href = info.homeUrl;
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = 'Open';
    openLink.setAttribute('aria-label', `Open ${info.label}`);

    actions.append(statusBadge, openLink);
    li.append(meta, actions);
    sessionList.append(li);
  }
}

function renderSessionError(msg) {
  sessionList.replaceChildren();
  const li = document.createElement('li');
  li.className = 'session-row';
  li.textContent = msg;
  sessionList.append(li);
}

function renderActiveTab(tab) {
  const platform = detectPlatformFromUrl(tab?.url);
  if (!platform) {
    activeTabPill.dataset.tone = 'muted';
    activeTabPill.textContent = '○ Standby';
    activeTabInfo.textContent = 'Switch to a Facebook, Instagram, or Threads tab to inspect posts and media.';
    scanTabBtn.disabled = true;
    return;
  }

  const label = PLATFORM_META[platform].label;
  activeTabPill.dataset.tone = 'live';
  activeTabPill.replaceChildren();
  const dot = document.createElement('span');
  dot.className = 'live-dot is-pulsing';
  dot.setAttribute('aria-hidden', 'true');
  activeTabPill.append(dot, document.createTextNode(`${label} Live`));

  activeTabInfo.textContent = tab.title || tab.url;
  scanTabBtn.disabled = false;
}

refreshBtn.addEventListener('click', () => {
  void loadState();
});

openSidepanelBtn.addEventListener('click', () => {
  const windowId = activeTabState?.windowId;
  if (windowId) {
    chrome.sidePanel.open({ windowId });
    window.close();
    return;
  }
  (async () => {
    const win = await chrome.windows.getLastFocused();
    if (win?.id) await chrome.sidePanel.open({ windowId: win.id });
    window.close();
  })();
});

scanTabBtn.addEventListener('click', async () => {
  if (!activeTabState?.id) return;
  scanTabBtn.disabled = true;
  scanTabBtn.textContent = 'Scanning…';
  try {
    await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.SCAN_TAB,
      tabId: activeTabState.id,
    });
    if (activeTabState.windowId) {
      await chrome.sidePanel.open({ windowId: activeTabState.windowId });
    }
    window.close();
  } finally {
    scanTabBtn.disabled = false;
    scanTabBtn.textContent = 'Scan & Open Panel';
  }
});

openDashboardBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_DASHBOARD });
  window.close();
});

document.addEventListener('DOMContentLoaded', () => {
  void loadState();
});
