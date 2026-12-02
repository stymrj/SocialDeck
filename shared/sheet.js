/**
 * Shared scroll-lock helper and Sheet drawer lifecycle helper (from Excitor FE spec).
 * Uses native modal <dialog class="sheet"> with focus containment and scroll restoration.
 */

/**
 * Locks document scroll while an overlay is open and returns a restore callback.
 * @returns {() => void}
 */
export function lockPageScroll() {
  const scrollY = window.scrollY;
  const scrollX = window.scrollX;
  const prevOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';

  return () => {
    document.documentElement.style.overflow = prevOverflow;
    window.scrollTo(scrollX, scrollY);
  };
}

/**
 * Opens a modal <dialog class="sheet"> with page scroll lock and light-dismiss outside sheet.
 * @param {HTMLDialogElement} dialog
 * @param {HTMLElement | null} [returnFocusEl]
 */
export function openSheetDialog(dialog, returnFocusEl = null) {
  if (dialog.open) return;
  const unlock = lockPageScroll();

  const onClose = () => {
    unlock();
    dialog.removeEventListener('close', onClose);
    if (returnFocusEl instanceof HTMLElement) {
      returnFocusEl.focus();
    }
  };

  dialog.addEventListener('close', onClose);
  dialog.showModal();
}
