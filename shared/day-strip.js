/**
 * Signature 24-hour Day Strip timeline component (Light Mode Instrument Panel).
 */

/**
 * Renders the 24-hour workspace Day Strip into a host container.
 * @param {HTMLElement} host
 * @param {object} options
 * @param {Array<{ id: string, kind: 'scan'|'library'|'draft', title: string, platform: string, timestamp: string, live?: boolean, detail?: object }>} options.events
 * @param {(eventItem: object) => void} [options.onSelect]
 * @param {boolean} [options.compact=false]
 */
export function renderDayStrip(host, { events = [], onSelect = null, compact = false } = {}) {
  host.replaceChildren();

  const wrapper = document.createElement('div');
  wrapper.className = 'day-strip';

  const track = document.createElement('div');
  track.className = 'day-strip-track';
  if (compact) track.style.blockSize = '26px';

  const grid = document.createElement('div');
  grid.className = 'day-strip-grid';
  for (let i = 0; i < 8; i++) {
    grid.append(document.createElement('span'));
  }
  track.append(grid);

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  const todaysEvents = events.filter((ev) => {
    const t = Date.parse(ev.timestamp);
    return Number.isFinite(t) && t >= todayStart && t < todayStart + dayMs;
  });

  for (const ev of todaysEvents) {
    const t = Date.parse(ev.timestamp);
    const pct = Math.max(0.5, Math.min(97.5, ((t - todayStart) / dayMs) * 100));

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'day-strip-block';
    btn.dataset.kind = ev.kind;
    if (ev.live) btn.dataset.live = 'true';
    btn.style.insetInlineStart = `${pct.toFixed(2)}%`;
    btn.style.inlineSize = ev.kind === 'scan' ? '3%' : '1.6%';
    const timeStr = new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    btn.setAttribute('aria-label', `${ev.kind} at ${timeStr}: ${ev.title}`);

    if (onSelect) {
      btn.addEventListener('click', () => onSelect(ev));
    }
    track.append(btn);
  }

  const nowPct = Math.max(0, Math.min(99.5, ((now.getTime() - todayStart) / dayMs) * 100));
  const needle = document.createElement('div');
  needle.className = 'day-strip-needle';
  needle.style.insetInlineStart = `${nowPct.toFixed(2)}%`;
  needle.setAttribute('aria-hidden', 'true');
  track.append(needle);

  wrapper.append(track);

  const scale = document.createElement('div');
  scale.className = 'day-strip-scale tnum';
  const markers = compact ? ['00:00', '08:00', '16:00', '24:00'] : ['00:00', '06:00', '12:00', '18:00', '24:00'];
  for (const label of markers) {
    const span = document.createElement('span');
    span.textContent = label;
    scale.append(span);
  }
  wrapper.append(scale);

  if (!compact) {
    const scansCount = todaysEvents.filter((e) => e.kind === 'scan').length;
    const savedCount = todaysEvents.filter((e) => e.kind === 'library').length;
    const draftsCount = todaysEvents.filter((e) => e.kind === 'draft').length;

    const summary = document.createElement('p');
    summary.className = 'day-strip-summary tnum';
    summary.textContent = todaysEvents.length === 0
      ? 'No scans, saved items, or drafts logged yet today. Needle marks current time.'
      : `Today: ${scansCount} scans · ${savedCount} saved · ${draftsCount} drafts (click any marker for details)`;
    wrapper.append(summary);
  }

  host.append(wrapper);
}
