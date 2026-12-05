import { STORAGE_KEYS } from '../background/config.js';
import { downloadTextFile } from '../shared/storage-service.js';
import { showToast } from '../shared/toast.js';
import { filterItems, itemsToCsv, itemsToJson, PLATFORM_TOOLS, protectKey, TOOL_GROUPS } from '../shared/tools/catalog.js';
import { createZip, mediaFileName } from '../shared/tools/extras.js';
import { MAX_PER_DAY, readSchedules } from '../shared/tools/schedule.js';
import { createInstagramClient } from '../shared/tools/instagram.js';
import { createThreadsClient } from '../shared/tools/threads.js';
import { createFacebookClient } from '../shared/tools/facebook.js';
import { abortableSleep, estimateDurationMs, FatalToolError, PACE_PRESETS, runBatch } from '../shared/tools/runner.js';
import { button, icon, openAndScan, platformMark, relativeTime } from '../shared/ui.js';

const PAGE_SIZE = 200;
const PLATFORMS = {
  instagram: { id: 'instagram', label: 'Instagram', client: createInstagramClient(), cookieDomains: ['instagram.com'] },
  threads: { id: 'threads', label: 'Threads', client: createThreadsClient(), cookieDomains: ['threads.com', 'threads.net'] },
  facebook: {
    id: 'facebook',
    label: 'Facebook',
    client: createFacebookClient(),
    cookieDomains: ['facebook.com'],
    note: ' These tools click the buttons in a separate Facebook window: keep it open and visible, and set Facebook to English.',
  },
};
let site = PLATFORMS.instagram;


const platformTabs = document.getElementById('tools-platforms');
const emptyArt = document.getElementById('tool-empty-art');
const riskText = document.getElementById('tool-risk');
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
const jsonBtn = document.getElementById('tool-json-btn');
const inputField = document.getElementById('tool-input-field');
const inputLabel = document.getElementById('tool-input-label');
const toolInput = document.getElementById('tool-input');
const noteEl = document.getElementById('tool-note');
const runbar = document.getElementById('tool-runbar');
const scheduleBtn = document.getElementById('tool-schedule-btn');
const schedulesHost = document.getElementById('tool-schedules');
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
  ownerId: null, // account the loaded list belongs to
};

const USER_FLAGS = [['all', 'Everyone'], ['not-verified', 'Not verified'], ['verified', 'Verified'], ['private', 'Private'], ['public', 'Public']];
const POST_FLAGS = [['all', 'All posts'], ['photo', 'Photos'], ['video', 'Videos']];

const POST_FLAGS_THREADS = [['all', 'All posts'], ['text', 'Text only'], ['media', 'With media']];
const accountChanged = () => `The ${site.label} account changed since this list was loaded. Load the list again.`;

/** Tool data kept in this browser (follower snapshots), one entry per key. */
const toolStore = {
  async get(key) {
    const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_DATA);
    return data[STORAGE_KEYS.TOOL_DATA]?.[key] ?? null;
  },
  async set(key, value) {
    const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_DATA);
    await chrome.storage.local.set({ [STORAGE_KEYS.TOOL_DATA]: { ...(data[STORAGE_KEYS.TOOL_DATA] ?? {}), [key]: value } });
  },
};

function showNote(text) {
  noteEl.textContent = text ?? '';
  noteEl.hidden = !text;
}

const DOWNLOAD_PACE = Object.freeze({ id: 'download', label: 'download', minMs: 300, maxMs: 900, breakEvery: 0, breakMs: 0 });

const isPostTool = (tool) => ['post', 'saved item', 'reply', 'repost'].includes(tool.noun);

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
  state.protectedIds = new Set(data[STORAGE_KEYS.TOOL_PROTECTED]?.[site.id] ?? []);
}

async function saveProtected() {
  // Captured before the first await: the platform can change while storage is read.
  const platformId = site.id;
  const ids = [...state.protectedIds];
  const data = await chrome.storage.local.get(STORAGE_KEYS.TOOL_PROTECTED);
  await chrome.storage.local.set({
    [STORAGE_KEYS.TOOL_PROTECTED]: { ...(data[STORAGE_KEYS.TOOL_PROTECTED] ?? {}), [platformId]: ids },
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
    session = await site.client.getSession();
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
    statusEl.textContent = accountChanged();
  }
  const pill = document.createElement('span');
  pill.className = 'status-pill';
  if (session) {
    pill.dataset.tone = 'ok';
    const dot = document.createElement('span');
    dot.className = 'live-dot';
    pill.append(dot, document.createTextNode(`${site.label} signed in`));
    accountHost.append(pill);
  } else {
    pill.dataset.tone = 'warn';
    pill.textContent = `${site.label} not signed in`;
    const open = button(`Open ${site.label}`, { icon: 'open', variant: 'btn-sm' });
    open.addEventListener('click', () => {
      void openAndScan({ platform: site.id, scan: false });
    });
    accountHost.append(pill, open);
  }
  return Boolean(session);
}

function renderCatalog() {
  catalogHost.replaceChildren();
  for (const group of TOOL_GROUPS) {
    const tools = PLATFORM_TOOLS[site.id].filter((tool) => tool.group === group);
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
      btn.dataset.group = tool.group;
      btn.dataset.initial = tool.title[0];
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
  // Keeps the address on the open tool, so a shortcut to another tool is always a change.
  history.replaceState(null, '', `#tools/${tool.id}`);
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
  const postFlags = site.id === 'threads' ? POST_FLAGS_THREADS : POST_FLAGS;
  // Facebook lists are read from the page, which shows none of these properties.
  const flags = tool.lists ?? (site.id === 'facebook' ? [['all', 'Everything']] : isPostTool(tool) ? postFlags : USER_FLAGS);
  inputField.hidden = !tool.input;
  inputLabel.textContent = tool.input?.label ?? '';
  toolInput.placeholder = tool.input?.placeholder ?? '';
  toolInput.value = '';
  showNote('');
  // A tool without an action only shows and exports its list.
  runbar.hidden = !tool.action;
  hideProtectedToggle.closest('.switch').hidden = !tool.action;
  paceSelect.closest('.field').hidden = tool.action === 'zip';
  dryToggle.closest('.switch').hidden = Boolean(tool.readOnly);
  dryToggle.checked = false;
  riskText.hidden = !tool.action || Boolean(tool.readOnly);
  for (const [value, label] of flags) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    flagSelect.append(opt);
  }
  progressBox.hidden = true;
  logEl.replaceChildren();
  statusEl.textContent = `Press Load list to fetch your data from ${site.label}.`;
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
  return visibleItems().filter((item) => !state.protectedIds.has(protectKey(item)) && state.outcome.get(item.id) !== 'done');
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
  // Scheduled batches run in the background, which cannot click through a Facebook window.
  scheduleBtn.hidden = !tool?.action || Boolean(tool.readOnly) || site.id === 'facebook';
  scheduleBtn.disabled = count === 0 || Boolean(state.running);
  runBtn.textContent = tool ? `${dryToggle.checked ? 'Dry run' : tool.verb} ${count || ''}`.trim() : 'Run';
  exportBtn.disabled = state.items.length === 0;
  jsonBtn.disabled = state.items.length === 0;
  loadBtn.disabled = Boolean(state.running);
}

function renderRow(item) {
  const row = document.createElement('div');
  row.className = 'tool-row';
  const isProtected = state.protectedIds.has(protectKey(item));
  const outcome = state.outcome.get(item.id);
  if (isProtected) row.dataset.protected = 'true';
  if (outcome) row.dataset.outcome = outcome;

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = state.selected.has(item.id);
  check.disabled = isProtected || outcome === 'done' || Boolean(state.running);
  check.hidden = !state.tool.action;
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
  if (item.flags?.story) parts.push('story');
  if (item.media?.length > 1) parts.push(`${item.media.length} files`);
  if (item.note) parts.push(item.note);
  if (item.stats?.likes != null) parts.push(`${item.stats.likes} likes`);
  sub.textContent = parts.filter(Boolean).join(' · ');
  text.append(title, sub);

  const actions = document.createElement('div');
  actions.className = 'tab-row-actions';
  if (outcome) {
    const pill = document.createElement('span');
    pill.className = 'status-pill';
    pill.dataset.tone = outcome === 'done' ? 'ok' : 'warn';
    pill.textContent = outcome === 'done' ? (state.tool.doneLabel ?? 'Done') : 'Failed';
    actions.append(pill);
  }
  const protect = button(isProtected ? 'Protected' : 'Protect', {
    variant: `btn-sm ${isProtected ? '' : 'btn-ghost'}`.trim(),
    title: isProtected ? `Stop protecting ${item.title}` : `Never act on ${item.title}`,
  });
  protect.disabled = Boolean(state.running);
  protect.addEventListener('click', async () => {
    if (state.protectedIds.has(protectKey(item))) {
      state.protectedIds.delete(protectKey(item));
    } else {
      state.protectedIds.add(protectKey(item));
      state.selected.delete(item.id);
    }
    await saveProtected();
    renderList();
  });
  if (state.tool.action && !state.tool.readOnly) actions.append(protect);
  if (item.url) {
    const open = document.createElement('a');
    open.className = 'btn btn-sm btn-icon btn-ghost';
    open.href = item.url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.title = `Open on ${site.label}`;
    open.setAttribute('aria-label', `Open ${item.title} on ${site.label}`);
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
  showNote('');
  statusEl.textContent = `Loading from ${site.label}…`;
  renderList();
  try {
    const { userId } = await site.client.getSession();
    state.ownerId = userId;
    const items = await tool.load(site.client, {
      signal: controller.signal,
      sleep: abortableSleep,
      input: toolInput.value,
      store: toolStore,
      accountKey: `${site.id}:${userId}`,
      ownerId: userId,
      onNote: (text) => {
        if (state.tool === tool) showNote(text);
      },
      onProgress: (count) => {
        statusEl.textContent = `Loading from ${site.label}… ${count} so far`;
      },
    });
    const current = await site.client.getSession();
    // Checked after the last await: the user may have picked another tool meanwhile.
    if (state.tool !== tool) return;
    if (current.userId !== userId) throw new Error(accountChanged());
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
    confirmText.textContent = tool.readOnly
      ? `This reads from ${site.label} and changes nothing on your account. Keep this tab open until it finishes.`
      : dryRun
      ? `SocialDeck walks through the list at ${pace.label} pace without changing anything. It takes ${formatDuration(estimateDurationMs(count, pace))}.`
      : `This changes your ${site.label} account and takes ${formatDuration(estimateDurationMs(count, pace))} at ${pace.label} pace. Keep this tab open; you can stop at any time, but finished actions are not undone.`;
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
  const targets = state.items.filter((item) => state.selected.has(item.id) && !state.protectedIds.has(protectKey(item)));
  if (targets.length === 0) return;
  const pace = tool.action === 'zip' ? DOWNLOAD_PACE : PACE_PRESETS[paceSelect.value] ?? PACE_PRESETS.safe;
  const dryRun = dryToggle.checked && !tool.readOnly;
  if (!(await askConfirm(tool, targets.length, pace, dryRun))) return;

  const controller = new AbortController();
  state.running = controller;
  progressBox.hidden = false;
  logEl.replaceChildren();
  progressBar.max = targets.length;
  progressBar.value = 0;
  stopBtn.disabled = false;
  renderList();

  const zip = tool.action === 'zip' ? createZip() : null;
  /** Fetches every file of a post into the archive; files the CDN refuses fail the post. */
  const archive = async (item) => {
    for (const [index, file] of item.media.entries()) {
      const response = await fetch(file.url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Download failed (${response.status}). The link may have expired: load the list again.`);
      zip.add(mediaFileName(item, index, file), new Uint8Array(await response.arrayBuffer()));
    }
  };
  const action = zip ? archive : site.client.actions[tool.action];
  const ownerId = state.ownerId;
  // The list belongs to the account that loaded it; never act on it as another account.
  const perform = async (item) => {
    if ((await site.client.getSession()).userId !== ownerId) throw new FatalToolError(accountChanged(), 'account-changed');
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
        if (event.result?.note) event.item.note = event.result.note;
        progressBar.value = event.index + 1;
        progressText.textContent = `${event.done} done · ${event.failed} failed · ${event.total - event.index - 1} left`;
        logLine(`${dryRun ? 'Would ' + tool.verb.toLowerCase() : tool.verb} ${event.item.title}${event.result?.note ? `: ${event.result.note}` : ''}`, 'ok');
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

  if (zip?.count) {
    const url = URL.createObjectURL(zip.finish());
    const link = document.createElement('a');
    link.href = url;
    link.download = `socialdeck-${site.id}-media-${Date.now()}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    logLine(`Saved ${zip.count} files in one ZIP`, 'ok');
  }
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
  await recordRun({ title: `${site.label}: ${tool.title}`, dryRun, done: summary.done, failed: summary.failed, reason: summary.reason });
  renderList();
}

async function renderSchedules() {
  const schedules = await readSchedules(chrome.storage.local);
  schedulesHost.replaceChildren();
  if (schedules.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted-text';
    p.textContent = 'None. Select items in a tool and press Schedule.';
    schedulesHost.append(p);
    return;
  }
  for (const schedule of schedules) {
    const row = document.createElement('div');
    row.className = 'stack-item';
    const head = document.createElement('div');
    head.className = 'stack-item-head';
    const name = document.createElement('span');
    name.textContent = `${PLATFORMS[schedule.platform]?.label ?? schedule.platform}: ${schedule.title}`;
    const state = document.createElement('span');
    state.className = 'status-pill';
    const finished = schedule.queue.length === 0;
    state.dataset.tone = finished ? 'ok' : schedule.paused ? 'warn' : 'info';
    state.textContent = finished ? 'Finished' : schedule.paused ? 'Paused' : `${schedule.perDay} a day`;
    head.append(name, state);
    const detail = document.createElement('p');
    detail.className = 'tnum';
    detail.textContent = `${schedule.done} done · ${schedule.failed} failed · ${schedule.queue.length} left`;
    const bar = document.createElement('progress');
    bar.max = schedule.total;
    bar.value = schedule.total - schedule.queue.length;
    row.append(head, detail, bar);
    if (schedule.message) {
      const message = document.createElement('p');
      message.className = 'muted-text';
      message.textContent = schedule.message;
      row.append(message);
    }
    const actions = document.createElement('div');
    actions.className = 'tab-row-actions';
    if (!finished) {
      const toggle = button(schedule.paused ? 'Resume' : 'Pause', { variant: 'btn-sm' });
      toggle.addEventListener('click', () => {
        void chrome.runtime.sendMessage({ type: 'SCHEDULE_CHANGE', id: schedule.id, op: schedule.paused ? 'resume' : 'pause' });
      });
      actions.append(toggle);
    }
    const remove = button(finished ? 'Clear' : 'Delete', { variant: 'btn-sm btn-ghost' });
    remove.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'SCHEDULE_CHANGE', id: schedule.id, op: 'delete' });
    });
    actions.append(remove);
    row.append(actions);
    schedulesHost.append(row);
  }
}

async function scheduleSelection() {
  const tool = state.tool;
  const targets = state.items.filter((item) => state.selected.has(item.id) && !state.protectedIds.has(protectKey(item)));
  if (!tool || targets.length === 0) return;
  if (dryToggle.checked) {
    showToast('A schedule makes real changes. Turn off Dry run to schedule.', { tone: 'error' });
    return;
  }
  const answer = prompt(`${tool.verb} ${plural(targets.length, tool.noun)} in daily batches.\nHow many a day? (1-${MAX_PER_DAY})`, '20');
  if (answer === null) return;
  const perDay = Number.parseInt(answer, 10);
  if (!(perDay >= 1 && perDay <= MAX_PER_DAY)) {
    showToast(`Enter a number from 1 to ${MAX_PER_DAY}.`, { tone: 'error' });
    return;
  }
  const saved = await chrome.runtime.sendMessage({
    type: 'SCHEDULE_ADD',
    schedule: {
      platform: site.id,
      tool: { id: tool.id, title: tool.title, verb: tool.verb, action: tool.action },
      ownerId: state.ownerId,
      items: targets.map((item) => ({ id: item.id, title: item.title })),
      perDay,
    },
  });
  if (!saved?.ok) {
    showToast(saved?.error ?? 'Could not save the schedule.', { tone: 'error' });
    return;
  }
  for (const item of targets) state.selected.delete(item.id);
  renderList();
  showToast(`Scheduled. About ${Math.ceil(targets.length / perDay)} days at ${perDay} a day; the first batch starts now. Chrome must be open for a batch to run.`, { tone: 'success' });
}

scheduleBtn.addEventListener('click', () => {
  void scheduleSelection();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEYS.TOOL_SCHEDULES]) void renderSchedules();
});

loadBtn.addEventListener('click', () => {
  void loadList();
});
exportBtn.addEventListener('click', () => {
  downloadTextFile(`socialdeck-${state.tool.id}-${Date.now()}.csv`, itemsToCsv(visibleItems()), 'text/csv');
});
jsonBtn.addEventListener('click', () => {
  downloadTextFile(`socialdeck-${state.tool.id}-${Date.now()}.json`, itemsToJson(visibleItems()));
});
toolInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void loadList();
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
  // Clients that work through a page can also halt the item in progress.
  void site.client.cancel?.();
  stopBtn.disabled = true;
});
window.addEventListener('beforeunload', (event) => {
  if (state.running) event.preventDefault();
});
chrome.cookies.onChanged.addListener((change) => {
  const mine = site.cookieDomains.some((domain) => change.cookie.domain.endsWith(domain));
  if (mine && ['sessionid', 'ds_user_id', 'c_user'].includes(change.cookie.name)) void renderAccount();
});

let ready = false;
// Read at load: selecting the first platform resets the address before the dashboard reads it.
let wanted = location.hash.startsWith('#tools/') ? location.hash.slice(7) : '';
/** Opens a tool by id, switching to its platform first. */
async function openTool(toolId) {
  const platform = Object.keys(PLATFORM_TOOLS).find((key) => PLATFORM_TOOLS[key].some((tool) => tool.id === toolId));
  if (!platform || state.running) return;
  if (site.id !== platform) await selectPlatform(platform);
  selectTool(PLATFORM_TOOLS[platform].find((tool) => tool.id === toolId));
}
document.addEventListener('socialdeck:open-tool', (event) => {
  wanted = event.detail;
  if (ready) void openTool(wanted);
});

async function selectPlatform(id) {
  if (state.running) {
    showToast('Stop the current run before switching platforms.', { tone: 'error' });
    return;
  }
  state.loading?.abort();
  if (location.hash.startsWith('#tools/')) history.replaceState(null, '', '#tools');
  site = PLATFORMS[id];
  state.tool = null;
  state.items = [];
  state.loaded = false;
  state.ownerId = null;
  state.selected.clear();
  state.outcome.clear();
  for (const tab of platformTabs.querySelectorAll("[role='tab']")) {
    const active = tab.dataset.platform === id;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  panel.hidden = true;
  emptyState.hidden = false;
  emptyArt.replaceChildren(platformMark(id, 30));
  riskText.textContent = `Bulk actions are against the ${site.label} terms and too many too fast can get an account limited. Start with a small batch on Safe pace.${site.note ?? ''}`;
  await loadProtected();
  renderCatalog();
  await renderAccount();
}

platformTabs.addEventListener('click', (event) => {
  const tab = event.target.closest("[role='tab']");
  if (!tab || tab.disabled || tab.dataset.platform === site.id) return;
  void selectPlatform(tab.dataset.platform);
});

platformTabs.addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = [...platformTabs.querySelectorAll("[role='tab']:not(:disabled)")];
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  event.preventDefault();
  const step = event.key === 'ArrowRight' ? 1 : -1;
  const next = event.key === 'Home' ? tabs[0]
    : event.key === 'End' ? tabs[tabs.length - 1]
      : tabs[(index + step + tabs.length) % tabs.length];
  next.focus();
  if (next.dataset.platform !== site.id) void selectPlatform(next.dataset.platform);
});

document.addEventListener('DOMContentLoaded', async () => {
  for (const preset of Object.values(PACE_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = `${preset.label} pace (${preset.minMs / 1000}-${preset.maxMs / 1000}s)`;
    paceSelect.append(opt);
  }
  await selectPlatform('instagram');
  ready = true;
  if (wanted) await openTool(wanted);
  await renderHistory();
  await renderSchedules();
});
