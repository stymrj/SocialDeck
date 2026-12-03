import { PLATFORM_TOOLS, TOOL_GROUPS } from './tools/catalog.js';

const LABELS = { instagram: 'Instagram', threads: 'Threads', facebook: 'Facebook' };

/**
 * Lists every account tool, one platform at a time, so no feature is hidden behind the dashboard.
 * @param {HTMLElement} host
 * @param {(toolId: string) => void} onOpen
 */
export function renderToolsMenu(host, onOpen) {
  const tabs = document.createElement('div');
  tabs.className = 'tablist tools-menu-tabs';
  const list = document.createElement('div');
  list.className = 'tools-menu-list';

  const show = (platform) => {
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.platform === platform));
    list.replaceChildren();
    for (const group of TOOL_GROUPS) {
      const tools = PLATFORM_TOOLS[platform].filter((tool) => tool.group === group);
      if (tools.length === 0) continue;
      const heading = document.createElement('p');
      heading.className = 'eyebrow tools-menu-group';
      heading.textContent = group;
      list.append(heading);
      for (const tool of tools) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'tools-menu-item';
        item.dataset.group = group;
        item.dataset.tool = tool.id;
        item.title = tool.desc;
        item.textContent = tool.title;
        item.addEventListener('click', () => onOpen(tool.id));
        list.append(item);
      }
    }
  };

  for (const platform of Object.keys(PLATFORM_TOOLS)) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.dataset.platform = platform;
    tab.textContent = `${LABELS[platform]} (${PLATFORM_TOOLS[platform].length})`;
    tab.addEventListener('click', () => show(platform));
    tabs.append(tab);
  }
  host.replaceChildren(tabs, list);
  show('instagram');
}
