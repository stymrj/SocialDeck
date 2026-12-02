import { STORAGE_KEYS } from '../background/config.js';
import { downloadTextFile } from '../shared/storage-service.js';
import { showToast } from '../shared/toast.js';
import { filterItems, INSTAGRAM_TOOLS, itemsToCsv, TOOL_GROUPS } from '../shared/tools/catalog.js';
import { createInstagramClient } from '../shared/tools/instagram.js';
import { abortableSleep, estimateDurationMs, FatalToolError, PACE_PRESETS, runBatch } from '../shared/tools/runner.js';
import { button, icon, openAndScan, platformMark, relativeTime } from '../shared/ui.js';

const PAGE_SIZE = 200;
const client = createInstagramClient();

const accountHost = document.getElementById('tools-account');
const catalogHost = document.getElementById('tool-catalog');
const historyHost = document.getElementById('tool-history');
const emptyState = document.getElementById('tool-empty');
const panel = document.getElementById('tool-panel');
const titleEl = document.getElementById('tool-title');
const descEl = document.getElementById('tool-desc');
const untestedBadge = document.getElementById('tool-untested');
const loadBtn = document.getElementById('tool-load-btn');
const exportBtn = document.getElementById('tool-export-btn');
const searchInput = document.getElementById('tool-search');
const flagSelect = document.getElementById('tool-flag');
const hideProtectedToggle = document.getElementById('tool-hide-protected');
const statusEl = document.getElementById('tool-status');
const listEl = document.getElementById('tool-list');
const moreBtn = document.getElementById('tool-more');
const selectAll = document.getElementById('tool-select-all');
const selectedText = document.getElementById('tool-selected-text');
const paceSelect = document.getElementById('tool-pace');
const dryToggle = document.getElementById('tool-dry');
const runBtn = document.getElementById('tool-run-btn');
const progressBox = document.getElementById('tool-progress');
const progressText = document.getElementById('tool-progress-text');
const progressBar = document.getElementById('tool-progress-bar');
const stopBtn = document.getElementById('tool-stop-btn');
const logEl = document.getElementById('tool-log');
const confirmDialog = document.getElementById('tool-confirm');
const confirmTitle = document.getElementById('tool-confirm-title');
const confirmText = document.getElementById('tool-confirm-text');
const confirmBtn = document.getElementById('tool-confirm-btn');

const state = {
  tool: null,
  items: [],
  loaded: false,
  selected: new Set(),
  protectedIds: new Set(),
  outcome: new Map(), // item id -> 'done' | 'failed'
  shown: PAGE_SIZE,
  loading: null,
  running: null,
  ownerId: null, // Instagram account the loaded list belongs to
};

const USER_FLAGS = [['all', 'Everyone'], ['not-verified', 'Not verified'], ['verified', 'Verified'], ['private', 'Private'], ['public', 'Public']];
const POST_FLAGS = [['all', 'All posts'], ['photo', 'Photos'], ['video', 'Videos']];

const ACCOUNT_CHANGED = 'The Instagram account changed since this list was loaded. Load the list again.';

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function formatDuration(ms) {
  const mins = Math.round(ms / 60000);
  if (mins < 1) return 'under a minute';
  if (mins < 60) return `about ${mins} min`;
  return `about ${Math.floor(mins / 60)} h ${mins % 60} min`;
}

async function loadProtected() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_PROTECTED);
  state.protectedIds = new Set(data[STORAGE_KEYS.TOOL_PROTECTED]?.instagram ?? []);
}

async function saveProtected() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_PROTECTED);
  await chrome.storage.local.set({
    [STORAGE_KEYS.TOOL_PROTECTED]: { ...(data[STORAGE_KEYS.TOOL_PROTECTED] ?? {}), instagram: [...state.protectedIds] },
  });
}

async function recordRun(summary) {
  const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_RUNS);
  const runs = Array.isArray(data[STORAGE_KEYS.TOOL_RUNS]) ? data[STORAGE_KEYS.TOOL_RUNS] : [];
  await chrome.storage.local.set({
    [STORAGE_KEYS.TOOL_RUNS]: [{ id: crypto.randomUUID(), at: new Date().toISOString(), ...summary }, ...runs].slice(0, 30),
  });
  await renderHistory();
}

async function renderHistory() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_RUNS);
  const runs = Array.isArray(data[STORAGE_KEYS.TOOL_RUNS]) ? data[STORAGE_KEYS.TOOL_RUNS] : [];
  historyHost.replaceChildren();
  if (runs.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = 'No runs yet.';
    historyHost.append(p);
    return;
  }
  for (const run of runs.slice(0, 6)) {
    const row = document.createElement('div');
    row.className = 'stack-item';
    const head = document.createElement('div');
    head.className = 'stack-item-head';
    const name = document.createElement('span');
    name.textContent = run.dryRun ? `${run.title} (dry run)` : run.title;
    const when = document.createElement('span');
    when.className = 'muted-text tnum';
    when.textContent = relativeTime(run.at);
    head.append(name, when);
    const detail = document.createElement('p');
    detail.className = 'tnum';
    detail.textContent = `${run.done} done · ${run.failed} failed · ${run.reason}`;
    row.append(head, detail);
    historyHost.append(row);
  }
}

async function renderAccount() {
  accountHost.replaceChildren();
  let session = null;
  try {
    session = await client.getSession();
  } catch {
    session = null;
  }
  if (state.loaded && !state.running && state.ownerId && session?.userId !== state.ownerId) {
    state.items = [];
    state.selected.clear();
    state.outcome.clear();
    state.loaded = false;
    loadBtn.textContent = 'Load list';
    renderList();
    statusEl.textContent = ACCOUNT_CHANGED;
  }
  const pill = document.createElement('span');
  pill.className = 'status-pill';
  if (session) {
    pill.dataset.tone = 'ok';
    const dot = document.createElement('span');
    dot.className = 'live-dot';
    pill.append(dot, document.createTextNode('Instagram signed in'));
    accountHost.append(pill);
  } else {
    pill.dataset.tone = 'warn';
    pill.textContent = 'Instagram not signed in';
    const open = button('Open Instagram', { icon: 'open', variant: 'btn-sm' });
    open.addEventListener('click', () => {
      void openAndScan({ platform: 'instagram', scan: false });
    });
    accountHost.append(pill, open);
  }
  return Boolean(session);
}

function renderCatalog() {
  catalogHost.replaceChildren();
  for (const group of TOOL_GROUPS) {
    const tools = INSTAGRAM_TOOLS.filter((tool) => tool.group === group);
    if (tools.length === 0) continue;
    const heading = document.createElement('p');
    heading.className = 'eyebrow tool-group-title';
    heading.textContent = group;
    catalogHost.append(heading);
    for (const tool of tools) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tool-item';
      btn.dataset.tool = tool.id;
      if (state.tool?.id === tool.id) btn.setAttribute('aria-current', 'true');
      const name = document.createElement('strong');
      name.textContent = tool.title;
      const desc = document.createElement('span');
      desc.textContent = tool.desc;
      btn.append(name, desc);
      btn.addEventListener('click', () => selectTool(tool));
      catalogHost.append(btn);
    }
  }
}

function selectTool(tool) {
  if (state.running) {
    showToast('Stop the current run before switching tools.', { tone: 'error' });
    return;
  }
  state.loading?.abort();
  state.tool = tool;
  state.items = [];
  state.loaded = false;
  state.selected.clear();
  state.outcome.clear();
  state.shown = PAGE_SIZE;

  emptyState.hidden = true;
  panel.hidden = false;
  titleEl.textContent = tool.title;
  descEl.textContent = tool.desc;
  untestedBadge.hidden = tool.confirmed;
  searchInput.value = '';
  flagSelect.replaceChildren();
  for (const [value, label] of tool.noun === 'post' || tool.noun === 'saved item' ? POST_FLAGS : USER_FLAGS) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    flagSelect.append(opt);
  }
  progressBox.hidden = true;
  logEl.replaceChildren();
  statusEl.textContent = 'Press Load list to fetch your data from Instagram.';
  renderCatalog();
  renderList();
}

function visibleItems() {
  return filterItems(state.items, {
    query: searchInput.value,
    flag: flagSelect.value,
    protectedIds: state.protectedIds,
    hideProtected: hideProtectedToggle.checked,
  });
}

/** Items that may be acted on: visible, not protected, not already done. */
function selectableItems() {
  return visibleItems().filter((item) => !state.protectedIds.has(item.id) && state.outcome.get(item.id) !== 'done');
}

function updateRunbar() {
  const tool = state.tool;
  const count = state.selected.size;
  const selectable = selectableItems();
  selectedText.textContent = `${count} selected`;
  selectAll.checked = selectable.length > 0 && selectable.every((item) => state.selected.has(item.id));
  selectAll.indeterminate = !selectAll.checked && count > 0;
  selectAll.disabled = selectable.length === 0 || Boolean(state.running);
  runBtn.disabled = count === 0 || Boolean(state.running);
  runBtn.textContent = tool ? `${dryToggle.checked ? 'Dry run' : tool.verb} ${count || ''}`.trim() : 'Run';
  exportBtn.disabled = state.items.length === 0;
  loadBtn.disabled = Boolean(state.running);
}

function renderRow(item) {
  const row = document.createElement('div');
  row.className = 'tool-row';
  const isProtected = state.protectedIds.has(item.id);
  const outcome = state.outcome.get(item.id);
  if (isProtected) row.dataset.protected = 'true';
  if (outcome) row.dataset.outcome = outcome;

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = state.selected.has(item.id);
  check.disabled = isProtected || outcome === 'done' || Boolean(state.running);
  check.setAttribute('aria-label', `Select ${item.title}`);
  check.addEventListener('change', () => {
    if (check.checked) state.selected.add(item.id);
    else state.selected.delete(item.id);
    updateRunbar();
  });

  const avatar = document.createElement('span');
  avatar.className = `tool-avatar tool-avatar-${item.kind}`;
  if (item.image) {
    const img = document.createElement('img');
    img.src = item.image;
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove());
    avatar.append(img);
  }

  const text = document.createElement('div');
  text.className = 'recent-text';
  const title = document.createElement('strong');
  title.textContent = item.title;
  const sub = document.createElement('span');
  const parts = [item.subtitle];
  if (item.flags?.verified) parts.push('verified');
  if (item.flags?.private) parts.push('private');
  if (item.flags?.video) parts.push('video');
  if (item.stats?.likes != null) parts.push(`${item.stats.likes} likes`);
  sub.textContent = parts.filter(Boolean).join(' · ');
  text.append(title, sub);

  const actions = document.createElement('div');
  actions.className = 'tab-row-actions';
  if (outcome) {
    const pill = document.createElement('span');
    pill.className = 'status-pill';
    pill.dataset.tone = outcome === 'done' ? 'ok' : 'warn';
    pill.textContent = outcome === 'done' ? 'Done' : 'Failed';
    actions.append(pill);
  }
  const protect = button(isProtected ? 'Protected' : 'Protect', {
    variant: `btn-sm ${isProtected ? '' : 'btn-ghost'}`.trim(),
    title: isProtected ? `Stop protecting ${item.title}` : `Never act on ${item.title}`,
  });
  protect.disabled = Boolean(state.running);
  protect.addEventListener('click', async () => {
    if (state.protectedIds.has(item.id)) {
      state.protectedIds.delete(item.id);
    } else {
      state.protectedIds.add(item.id);
      state.selected.delete(item.id);
    }
    await saveProtected();
    renderList();
  });
  actions.append(protect);
  if (item.url) {
    const open = document.createElement('a');
    open.className = 'btn btn-sm btn-icon btn-ghost';
    open.href = item.url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.title = 'Open on Instagram';
    open.setAttribute('aria-label', `Open ${item.title} on Instagram`);
    open.append(icon('open', 14));
    actions.append(open);
  }

  row.append(check, avatar, text, actions);
  return row;
}

function renderList() {
  const visible = visibleItems();
  listEl.replaceChildren();
  for (const item of visible.slice(0, state.shown)) listEl.append(renderRow(item));
  moreBtn.hidden = visible.length <= state.shown;
  moreBtn.textContent = `Show more (${visible.length - state.shown} hidden)`;
  if (state.loaded && !state.loading) {
    statusEl.textContent = state.items.length === 0
      ? 'Nothing to show here. The list is empty.'
      : `${plural(visible.length, state.tool.noun)} shown of ${state.items.length} loaded · ${state.protectedIds.size} protected`;
  }
  updateRunbar();
}

async function loadList() {
  const tool = state.tool;
  if (!tool) return;
  if (state.loading) {
    state.loading.abort();
    return;
  }
  const controller = new AbortController();
  state.loading = controller;
  state.items = [];
  state.selected.clear();
  state.outcome.clear();
  state.shown = PAGE_SIZE;
  state.loaded = false;
  loadBtn.textContent = 'Stop loading';
  statusEl.textContent = 'Loading from Instagram…';
  renderList();
  try {
    const { userId } = await client.getSession();
    state.ownerId = userId;
    const items = await tool.load(client, {
      signal: controller.signal,
      sleep: abortableSleep,
      onProgress: (count) => {
        statusEl.textContent = `Loading from Instagram… ${count} so far`;
      },
    });
    const current = await client.getSession();
    // Checked after the last await: the user may have picked another tool meanwhile.
    if (state.tool !== tool) return;
    if (current.userId !== userId) throw new Error(ACCOUNT_CHANGED);
    state.items = items;
    state.loaded = true;
    if (controller.signal.aborted) showToast(`Loading stopped. ${items.length} loaded.`);
  } catch (error) {
    if (state.tool !== tool) return;
    const message = error instanceof Error ? error.message : 'Could not load the list.';
    statusEl.textContent = message;
    showToast(message, { tone: 'error' });
    void renderAccount();
  } finally {
    if (state.loading === controller) state.loading = null;
    loadBtn.textContent = state.loaded ? 'Reload list' : 'Load list';
    if (state.tool === tool) renderList();
  }
}

function logLine(text, tone = '') {
  const li = document.createElement('li');
  if (tone) li.dataset.tone = tone;
  li.textContent = `${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}  ${text}`;
  logEl.prepend(li);
  while (logEl.children.length > 200) logEl.lastElementChild.remove();
}

function askConfirm(tool, count, pace, dryRun) {
  return new Promise((resolve) => {
    confirmTitle.textContent = dryRun
      ? `Dry run on ${plural(count, tool.noun)}?`
      : `${tool.verb} ${plural(count, tool.noun)}?`;
    confirmText.textContent = dryRun
      ? `SocialDeck walks through the list at ${pace.label} pace without changing anything. It takes ${formatDuration(estimateDurationMs(count, pace))}.`
      : `This changes your Instagram account and takes ${formatDuration(estimateDurationMs(count, pace))} at ${pace.label} pace. Keep this tab open; you can stop at any time, but finished actions are not undone.`;
    confirmBtn.textContent = dryRun ? 'Start dry run' : `${tool.verb} ${count}`;
    const onClose = () => {
      confirmDialog.removeEventListener('close', onClose);
      resolve(confirmDialog.returnValue === 'confirm');
    };
    confirmDialog.addEventListener('close', onClose);
    confirmDialog.returnValue = '';
    confirmDialog.showModal();
  });
}

async function startRun() {
  const tool = state.tool;
  if (!tool || state.running) return;
  const targets = state.items.filter((item) => state.selected.has(item.id) && !state.protectedIds.has(item.id));
  if (targets.length === 0) return;
  const pace = PACE_PRESETS[paceSelect.value] ?? PACE_PRESETS.safe;
  const dryRun = dryToggle.checked;
  if (!(await askConfirm(tool, targets.length, pace, dryRun))) return;

  const controller = new AbortController();
  state.running = controller;
  progressBox.hidden = false;
  logEl.replaceChildren();
  progressBar.max = targets.length;
  progressBar.value = 0;
  stopBtn.disabled = false;
  renderList();

  const action = client.actions[tool.action];
  const ownerId = state.ownerId;
  // The list belongs to the account that loaded it; never act on it as another account.
  const perform = async (item) => {
    if ((await client.getSession()).userId !== ownerId) throw new FatalToolError(ACCOUNT_CHANGED, 'account-changed');
    return action(item);
  };
  const summary = await runBatch({
    items: targets,
    perform,
    pace,
    dryRun,
    signal: controller.signal,
    onEvent: (event) => {
      if (event.type === 'success') {
        if (!dryRun) {
          state.outcome.set(event.item.id, 'done');
          state.selected.delete(event.item.id);
        }
        progressBar.value = event.index + 1;
        progressText.textContent = `${event.done} done · ${event.failed} failed · ${event.total - event.index - 1} left`;
        logLine(`${dryRun ? 'Would ' + tool.verb.toLowerCase() : tool.verb} ${event.item.title}`, 'ok');
      } else if (event.type === 'failure') {
        state.outcome.set(event.item.id, 'failed');
        progressBar.value = event.index + 1;
        progressText.textContent = `${event.done} done · ${event.failed} failed · ${event.total - event.index - 1} left`;
        logLine(`${event.item.title}: ${event.message}`, 'bad');
      } else if (event.type === 'wait') {
        const secs = Math.round(event.waitMs / 1000);
        logLine(event.isBreak ? `Taking a ${formatDuration(event.waitMs)} break` : `Waiting ${secs}s`);
      }
    },
  });

  state.running = null;
  stopBtn.disabled = true;
  const reasonText = {
    completed: dryRun ? 'Dry run finished, nothing was changed' : 'Finished',
    stopped: 'Stopped by you',
    fatal: summary.message,
    'too-many-failures': summary.message,
  }[summary.reason];
  progressText.textContent = `${reasonText} · ${summary.done} done · ${summary.failed} failed`;
  logLine(reasonText, summary.reason === 'completed' ? 'ok' : 'bad');
  showToast(`${reasonText}. ${summary.done} done, ${summary.failed} failed.`, {
    tone: summary.reason === 'completed' && summary.failed === 0 ? 'success' : 'info',
  });
  await recordRun({ title: tool.title, dryRun, done: summary.done, failed: summary.failed, reason: summary.reason });
  renderList();
}

loadBtn.addEventListener('click', () => {
  void loadList();
});
exportBtn.addEventListener('click', () => {
  downloadTextFile(`socialdeck-${state.tool.id}-${Date.now()}.csv`, itemsToCsv(visibleItems()), 'text/csv');
});
for (const el of [searchInput, flagSelect, hideProtectedToggle]) {
  el.addEventListener('input', () => {
    state.shown = PAGE_SIZE;
    renderList();
  });
}
moreBtn.addEventListener('click', () => {
  state.shown += PAGE_SIZE;
  renderList();
});
selectAll.addEventListener('change', () => {
  const selectable = selectableItems();
  if (selectAll.checked) {
    for (const item of selectable) state.selected.add(item.id);
  } else {
    for (const item of selectable) state.selected.delete(item.id);
  }
  renderList();
});
dryToggle.addEventListener('change', updateRunbar);
runBtn.addEventListener('click', () => {
  void startRun();
});
stopBtn.addEventListener('click', () => {
  state.running?.abort();
  stopBtn.disabled = true;
});
window.addEventListener('beforeunload', (event) => {
  if (state.running) event.preventDefault();
});
chrome.cookies.onChanged.addListener((change) => {
  if (change.cookie.domain.endsWith('instagram.com') && ['sessionid', 'ds_user_id'].includes(change.cookie.name)) void renderAccount();
});

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('tool-empty-art').append(platformMark('instagram', 30));
  for (const preset of Object.values(PACE_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = `${preset.label} pace (${preset.minMs / 1000}-${preset.maxMs / 1000}s)`;
    paceSelect.append(opt);
  }
  await loadProtected();
  renderCatalog();
  await Promise.all([renderAccount(), renderHistory()]);
});
