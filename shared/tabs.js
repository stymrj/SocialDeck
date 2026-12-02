/**
 * Accessible single-row tablist controller supporting keyboard arrow keys,
 * roving tabindex, and hidden="until-found" beforematch synchronization.
 * @param {HTMLElement} container
 */
export function initTabs(container) {
  const tablist = container.querySelector('[role="tablist"]');
  if (!tablist) return;

  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  const panels = [...container.querySelectorAll('[role="tabpanel"]')];

  const activateTab = (nextTab, { focus = false } = {}) => {
    const targetLabelId = nextTab.id;
    for (const tab of tabs) {
      const selected = tab === nextTab;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
    }

    for (const panel of panels) {
      const match = panel.getAttribute('aria-labelledby') === targetLabelId;
      if (match) {
        panel.removeAttribute('hidden');
      } else {
        panel.setAttribute('hidden', 'until-found');
      }
    }

    nextTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focus) nextTab.focus();
  };

  for (const tab of tabs) {
    tab.addEventListener('click', () => activateTab(tab));
  }

  tablist.addEventListener('keydown', (event) => {
    const currentIndex = tabs.indexOf(document.activeElement);
    if (currentIndex === -1) return;

    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex !== -1) {
      event.preventDefault();
      activateTab(tabs[nextIndex], { focus: true });
    }
  });

  for (const panel of panels) {
    panel.addEventListener('beforematch', () => {
      const ownerId = panel.getAttribute('aria-labelledby');
      const ownerTab = tabs.find((t) => t.id === ownerId);
      if (ownerTab) activateTab(ownerTab);
    });
  }
}
