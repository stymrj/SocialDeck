import { renderToolsMenu } from '../shared/tools-menu.js';
import { MESSAGE_TYPES } from '../background/config.js';
import { detectPlatformFromUrl, PLATFORM_META, resolveSocialTarget } from '../shared/platform-utils.js';
import { getPreferences, setPreferences } from '../shared/storage-service.js';
import { button, icon, initTheme, openAndScan, platformMark, scanTab, withBusy } from '../shared/ui.js';

const PLATFORMS = ['instagram', 'facebook', 'threads'];

const versionBadge = document.getElementById('version-badge');
const sessionList = document.getElementById('session-list');
const activeCard = document.getElementById('active-card');
const activeTabPill = document.getElementById('active-tab-pill');
const activeTabInfo = document.getElementById('active-tab-info');
const launchGrid = document.getElementById('launch-grid');
const refreshBtn = document.getElementById('refresh-btn');
const scanTabBtn = document.getElementById('scan-tab-btn');
const deepToggle = document.getElementById('deep-toggle');
const openSidepanelBtn = document.getElementById('open-sidepanel-btn');
const openDashboardBtn = document.getElementById('open-dashboard-btn');

let activeTabState = null;

/**
 * chrome.sidePanel.open() only works synchronously inside a click, so it is called
 * before any await and failures (e.g. no window) are ignored.
 */
function openSidePanelNow() {
  const windowId = activeTabState?.windowId;
  if (!windowId) return;
  chrome.sidePanel.open({ windowId }).catch(() => {});
}

async function loadState() {
  versionBadge.textContent = `v${chrome.runtime.getManifest().version} · local only`;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabState = tab ?? null;
  renderActiveTab(activeTabState);

  const response = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_SESSION_STATUS });
  if (response?.ok) {
    renderSessions(response.sessions);
  } else {
    renderSessionError(response?.error || 'Unable to check accounts.');
  }
}

/** Opens (or switches to) the platform, shows the side panel and scans the page. */
function launch(platform) {
  // Send the request first: opening the side panel (or the new tab taking focus) can
  // dismiss the popup before a later message leaves it. The background worker finishes
  // the scan and the side panel picks up the result from storage.
  void openAndScan({ platform, deep: deepToggle.checked });
  openSidePanelNow();
}

function renderSessions(sessions) {
  sessionList.replaceChildren();

  for (const key of PLATFORMS) {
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
    sub.dataset.connected = String(info.connected);
    if (info.connected) {
      const dot = document.createElement('span');
      dot.className = 'live-dot';
      sub.append(dot, document.createTextNode(info.accountId ? `Signed in · ${info.accountId}` : 'Signed in'));
    } else {
      sub.textContent = 'Not signed in';
    }
    meta.append(name, sub);

    const actions = document.createElement('div');
    actions.className = 'session-actions';

    const openBtn = button('', { icon: 'open', variant: 'btn-sm btn-icon btn-ghost', title: `Open ${info.label}` });
    openBtn.addEventListener('click', () => {
      void openAndScan({ platform: key, scan: false });
    });

    const scanBtn = button('Scan', { icon: 'scan', variant: 'btn-sm', title: `Open ${info.label} and scan it` });
    scanBtn.addEventListener('click', () => launch(key));

    actions.append(openBtn, scanBtn);
    li.append(platformMark(key, 34), meta, actions);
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
  launchGrid.replaceChildren();

  if (!platform) {
    activeCard.dataset.state = 'idle';
    activeTabPill.dataset.tone = 'muted';
    activeTabPill.textContent = 'Not a social page';
    activeTabInfo.textContent = 'Pick a site: SocialDeck opens it (or switches to its tab) and scans it for you.';
    scanTabBtn.hidden = true;
    launchGrid.hidden = false;

    for (const key of PLATFORMS) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'launch-tile';
      tile.dataset.platform = key;
      const text = document.createElement('span');
      text.className = 'launch-tile-text';
      const strong = document.createElement('strong');
      strong.textContent = PLATFORM_META[key].label;
      const hint = document.createElement('span');
      hint.textContent = 'Open & scan';
      text.append(strong, hint);
      tile.append(platformMark(key, 32), text);
      tile.addEventListener('click', () => launch(key));
      launchGrid.append(tile);
    }
    return;
  }

  activeCard.dataset.state = 'live';
  activeTabPill.dataset.tone = 'live';
  activeTabPill.replaceChildren();
  const dot = document.createElement('span');
  dot.className = 'live-dot is-pulsing';
  dot.setAttribute('aria-hidden', 'true');
  activeTabPill.append(dot, document.createTextNode(`${PLATFORM_META[platform].label} ready`));

  activeTabInfo.textContent = tab.title || tab.url;
  launchGrid.hidden = true;
  scanTabBtn.hidden = false;
  scanTabBtn.replaceChildren(icon('scan', 15), document.createTextNode('Scan this page'));
}

refreshBtn.append(icon('refresh', 15));
refreshBtn.addEventListener('click', () => {
  void loadState();
});

openSidepanelBtn.prepend(icon('panel', 15));
openSidepanelBtn.addEventListener('click', () => {
  openSidePanelNow();
  window.close();
});

scanTabBtn.addEventListener('click', async () => {
  if (!activeTabState?.id) return;
  const pending = scanTab(activeTabState.id, { deep: deepToggle.checked });
  openSidePanelNow();
  const res = await withBusy(scanTabBtn, 'Scanning…', () => pending);
  if (res?.ok) {
    window.close();
    return;
  }
  activeTabPill.dataset.tone = 'warn';
  activeTabPill.textContent = 'Scan failed';
  activeTabInfo.textContent = res?.error || 'Could not scan this tab. Reload the page and try again.';
});

document.getElementById('url-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = document.getElementById('url-input');
  const value = input.value.trim();
  if (!value) {
    input.focus();
    return;
  }
  // Validate before opening the side panel: opening it dismisses the popup,
  // which would hide the error.
  const target = resolveSocialTarget(value);
  if (!target) {
    activeTabPill.dataset.tone = 'warn';
    activeTabPill.textContent = 'Check the link';
    activeTabInfo.textContent = 'Enter a Facebook, Instagram, or Threads link or @username.';
    input.select();
    return;
  }
  void openAndScan({ url: target.url, deep: deepToggle.checked });
  openSidePanelNow();
});

deepToggle.addEventListener('change', () => {
  void setPreferences({ deepScan: deepToggle.checked });
});

renderToolsMenu(document.getElementById('tools-menu'), async (toolId) => {
  await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_DASHBOARD, hash: `tools/${toolId}` });
  window.close();
});

openDashboardBtn.prepend(icon('grid', 15));
openDashboardBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_DASHBOARD });
  window.close();
});

document.addEventListener('DOMContentLoaded', async () => {
  void initTheme(document.getElementById('theme-btn'));
  deepToggle.checked = Boolean((await getPreferences()).deepScan);
  void loadState();
});
