/**
 * Accessible toast notification helper using popover="manual" and a polite live region.
 */

let toastCounter = 0;

/**
 * Displays a non-intrusive status toast inside #toast-region.
 * Pauses auto-hide while the user focuses or hovers inside the toast.
 * @param {string} message
 * @param {object} [options]
 * @param {'info' | 'success' | 'error'} [options.tone='info']
 * @param {number} [options.durationMs=4500] Set 0 for persistent until dismissed
 */
export function showToast(message, { tone = 'info', durationMs = 4500 } = {}) {
  // Suppress background toasts while a modal dialog is open
  if (document.querySelector('dialog[open]')) {
    announceLive(message);
    return;
  }

  const region = ensureToastRegion();
  const id = `sd-toast-${++toastCounter}`;

  const toast = document.createElement('div');
  toast.id = id;
  toast.className = 'toast';
  toast.setAttribute('popover', 'manual');
  toast.dataset.tone = tone;

  const textSpan = document.createElement('span');
  textSpan.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-sm';
  closeBtn.setAttribute('popovertarget', id);
  closeBtn.setAttribute('popovertargetaction', 'hide');
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.textContent = 'Close';

  toast.append(textSpan, closeBtn);
  region.append(toast);

  if (typeof toast.showPopover === 'function') {
    toast.showPopover();
  }

  announceLive(message);

  let timer = null;
  let paused = false;

  const removeToast = () => {
    if (timer) clearTimeout(timer);
    if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) {
      toast.hidePopover();
    }
    toast.remove();
  };

  const scheduleHide = () => {
    if (durationMs <= 0 || paused) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(removeToast, durationMs);
  };

  closeBtn.addEventListener('click', () => {
    const remaining = region.querySelector('.toast:not(#' + CSS.escape(id) + ') button');
    removeToast();
    if (remaining instanceof HTMLElement) {
      remaining.focus();
    }
  });

  toast.addEventListener('focusin', () => {
    paused = true;
    if (timer) clearTimeout(timer);
  });
  toast.addEventListener('focusout', () => {
    paused = false;
    scheduleHide();
  });
  toast.addEventListener('pointerenter', () => {
    paused = true;
    if (timer) clearTimeout(timer);
  });
  toast.addEventListener('pointerleave', () => {
    paused = false;
    scheduleHide();
  });

  scheduleHide();
}

function ensureToastRegion() {
  let region = document.getElementById('toast-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'toast-region';
    region.className = 'toast-region';
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', 'Notifications');
    document.body.append(region);
  }
  return region;
}

function announceLive(message) {
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
    return;
  }
  let live = document.getElementById('sd-live-announcer');
  if (!live) {
    const label = document.createElement('p');
    label.className = 'visually-hidden';
    label.textContent = 'Status announcements';
    live = document.createElement('div');
    live.id = 'sd-live-announcer';
    live.className = 'visually-hidden';
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    document.body.append(label, live);
  }
  live.textContent = '';
  requestAnimationFrame(() => {
    live.textContent = message;
  });
}
