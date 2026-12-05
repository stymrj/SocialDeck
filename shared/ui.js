import { MESSAGE_TYPES, STORAGE_KEYS } from '../background/config.js';
import { PLATFORM_META } from './platform-utils.js';
import { getPreferences, setPreferences } from './storage-service.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS = {
  facebook: ['M14 8.5V7c0-.8.4-1.2 1.3-1.2H17V3h-2.4C11.9 3 10.8 4.6 10.8 6.8v1.7H9V11h1.8v10H14V11h2.6l.4-2.5Z'],
  instagram: [
    'M7.5 3h9A4.5 4.5 0 0 1 21 7.5v9a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 3 16.5v-9A4.5 4.5 0 0 1 7.5 3Z',
    'M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z',
    'M17.2 6.8h.01',
  ],
  threads: [
    'M16.6 11.3c-.2-2.6-1.6-4-4.2-4-1.5 0-2.8.6-3.6 1.9',
    'M12.1 21c-5 0-7.6-3.3-7.6-9s2.6-9 7.6-9c3.7 0 6.1 1.9 7 5.2',
    'M12.1 21c3.4 0 5.9-1.8 5.9-4.6 0-2.9-2.5-4.3-5.7-4.3-2.3 0-3.8 1-3.8 2.6 0 1.5 1.3 2.5 3.1 2.5 2.6 0 3.9-1.8 3.9-4.9',
  ],
  scan: ['M4 8V6a2 2 0 0 1 2-2h2', 'M16 4h2a2 2 0 0 1 2 2v2', 'M20 16v2a2 2 0 0 1-2 2h-2', 'M8 20H6a2 2 0 0 1-2-2v-2', 'M8 12h8'],
  open: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4'],
  download: ['M12 4v11', 'm7 11 5 5 5-5', 'M5 20h14'],
  bookmark: ['m18 21-6-4-6 4V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16Z'],
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z', 'M12 2v2', 'M12 20v2', 'm4.9 4.9 1.4 1.4', 'm17.7 17.7 1.4 1.4', 'M2 12h2', 'M20 12h2', 'm4.9 19.1 1.4-1.4', 'm17.7 6.3 1.4-1.4'],
  moon: ['M20 14.500A8.5 8.5 0 0 1 9.5 4 7 7 0 1 0 20 14.500Z'],
  panel: ['M4 5h16v14H4Z', 'M14.5 5v14'],
  grid: ['M4 4h7v7H4Z', 'M13 4h7v7h-7Z', 'M13 13h7v7h-7Z', 'M4 13h7v7H4Z'],
  refresh: ['M20 11a8 8 0 0 0-14.5-4.300L4 8', 'M4 4v4h4', 'M4 13a8 8 0 0 0 14.5 4.300L20 16', 'M20 20v-4h-4'],
  video: ['M4 6h11v12H4Z', 'm15 10 5-3v10l-5-3'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.700l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.700l1-1'],
  copy: ['M9 9h11v11H9Z', 'M5 15H4V4h11v1'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
};

/**
 * Builds an inline stroke icon (no remote assets, CSP-safe).
 * @param {keyof typeof ICON_PATHS} name
 * @param {number} [size=16]
 */
export function icon(name, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  for (const d of ICON_PATHS[name] ?? []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** Round brand-coloured platform mark. */
export function platformMark(platform, size = 36) {
  const mark = document.createElement('span');
  mark.className = 'platform-mark';
  mark.dataset.platform = PLATFORM_META[platform] ? platform : 'unknown';
  mark.style.setProperty('--mark-size', `${size}px`);
  mark.append(icon(PLATFORM_META[platform] ? platform : 'link', Math.round(size * 0.55)));
  return mark;
}

/**
 * Creates a button with an optional leading icon.
 * @param {string} label
 * @param {{ icon?: string, variant?: string, title?: string }} [options]
 */
export function button(label, { icon: iconName, variant = '', title } = {}) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn ${variant}`.trim();
  if (iconName) btn.append(icon(iconName, 14));
  if (label) {
    const span = document.createElement('span');
    span.textContent = label;
    btn.append(span);
  }
  if (title) {
    btn.title = title;
    btn.setAttribute('aria-label', title);
  }
  return btn;
}

/** Shows a spinner label on a button while an async task runs, then restores it. */
export async function withBusy(btn, busyLabel, task) {
  const original = [...btn.childNodes];
  btn.disabled = true;
  btn.dataset.busy = 'true';
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  spinner.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = busyLabel;
  btn.replaceChildren(spinner, text);
  try {
    return await task();
  } finally {
    btn.replaceChildren(...original);
    btn.disabled = false;
    delete btn.dataset.busy;
  }
}

/**
 * Opens (or switches to) a platform page and scans it once it has loaded.
 * @param {{ platform?: string, url?: string, deep?: boolean, focus?: boolean, scan?: boolean }} request
 */
export function openAndScan(request) {
  return chrome.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_AND_SCAN, ...request });
}

export function scanTab(tabId, { deep = false } = {}) {
  const message = { type: MESSAGE_TYPES.SCAN_TAB, deep };
  if (Number.isInteger(tabId)) message.tabId = tabId;
  return chrome.runtime.sendMessage(message);
}

/** Applies the saved theme and keeps every open SocialDeck surface in sync. */
export async function initTheme(toggleBtn = null) {
  const apply = (theme) => {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    if (toggleBtn) {
      toggleBtn.replaceChildren(icon(resolved === 'dark' ? 'sun' : 'moon', 16));
      const label = resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
      toggleBtn.title = label;
      toggleBtn.setAttribute('aria-label', label);
    }
  };
  apply((await getPreferences()).appearance);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEYS.PREFERENCES]) {
      apply(changes[STORAGE_KEYS.PREFERENCES].newValue?.appearance);
    }
  });

  toggleBtn?.addEventListener('click', async () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    apply(next);
    await setPreferences({ appearance: next });
  });
}

export function relativeTime(iso) {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(then).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
