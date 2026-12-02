import { dayKey, dueItems } from './extras.js';
import { FatalToolError, PACE_PRESETS, runBatch } from './runner.js';

const KEY = 'toolSchedules';
export const SCHEDULE_ALARM = 'socialdeck:schedules';
export const MAX_PER_DAY = 50;

/** @param {{ get: Function, set: Function }} storage chrome.storage.local, or a stand-in. */
export async function readSchedules(storage) {
  const data = await storage.get(KEY);
  return Array.isArray(data[KEY]) ? data[KEY] : [];
}

/** Read-modify-write of one schedule; returns the stored result, or null if it is gone. */
export async function updateSchedule(storage, id, change) {
  const all = await readSchedules(storage);
  const index = all.findIndex((entry) => entry.id === id);
  if (index < 0) return null;
  const next = change(all[index]);
  if (next) all[index] = next;
  else all.splice(index, 1);
  await storage.set({ [KEY]: all });
  return next;
}

export async function addSchedule(storage, { platform, tool, ownerId, items, perDay }) {
  const schedule = {
    id: crypto.randomUUID(),
    platform,
    toolId: tool.id,
    title: tool.title,
    verb: tool.verb,
    action: tool.action,
    ownerId,
    perDay: Math.max(1, Math.min(MAX_PER_DAY, Math.round(perDay) || 1)),
    queue: items.map((item) => ({ id: item.id, title: item.title })),
    total: items.length,
    done: 0,
    failed: 0,
    day: '',
    doneToday: 0,
    paused: false,
    message: '',
    createdAt: Date.now(),
  };
  await storage.set({ [KEY]: [...(await readSchedules(storage)), schedule] });
  return schedule;
}

let busy = false;

/**
 * Runs today's remaining batch of every active schedule, one item at a time, saving
 * after each item so an interrupted batch continues on the next call.
 *
 * @param {object} deps
 * @param {{ get: Function, set: Function }} deps.storage
 * @param {Record<string, { getSession: Function, actions: object }>} deps.clients
 * @param {(platform: string) => Promise<Set<string>>} [deps.protectedIds]
 * @param {Function} [deps.sleep]
 * @param {() => number} [deps.now]
 */
export async function runDueSchedules({ storage, clients, protectedIds = async () => new Set(), sleep, now = Date.now }) {
  if (busy) return;
  busy = true;
  try {
    for (const stored of await readSchedules(storage)) {
      const client = clients[stored.platform];
      if (stored.paused || stored.queue.length === 0 || !client?.actions[stored.action]) continue;
      // Items protected since the schedule was made are dropped, never acted on.
      const shielded = await protectedIds(stored.platform);
      const listed = await updateSchedule(storage, stored.id, (entry) => ({
        ...entry,
        queue: entry.queue.filter((item) => !shielded.has(item.id)),
      }));
      const items = listed ? dueItems(listed, now()) : [];
      if (items.length === 0) continue;
      // Results are saved in order, before the next item starts.
      const unsaved = [];
      const save = async () => {
        while (unsaved.length) await settle(...unsaved.shift());
      };
      const controller = new AbortController();
      const settle = (item, ok) => updateSchedule(storage, listed.id, (entry) => {
        const today = dayKey(now());
        return {
          ...entry,
          queue: entry.queue.filter((queued) => queued.id !== item.id),
          done: entry.done + (ok ? 1 : 0),
          failed: entry.failed + (ok ? 0 : 1),
          day: today,
          doneToday: (entry.day === today ? entry.doneToday : 0) + 1,
        };
      });
      const summary = await runBatch({
        items,
        pace: { ...PACE_PRESETS.safe, breakEvery: 0 },
        signal: controller.signal,
        sleep,
        async perform(item) {
          await save();
          const live = (await readSchedules(storage)).find((entry) => entry.id === listed.id);
          // Paused or deleted from the dashboard while this batch was running.
          if (!live || live.paused) {
            controller.abort();
            throw new FatalToolError('Stopped from the dashboard.', 'stopped');
          }
          if ((await client.getSession()).userId !== listed.ownerId) {
            throw new FatalToolError('A different account is signed in. Sign in to the right one and resume.', 'account-changed');
          }
          return client.actions[listed.action](item);
        },
        onEvent: (event) => {
          // A fatal error is about the account, not the item: the item stays queued.
          if (event.type === 'success') unsaved.push([event.item, true]);
          if (event.type === 'failure' && !event.fatal) unsaved.push([event.item, false]);
        },
      });
      await save();
      if (summary.reason === 'fatal' || summary.reason === 'too-many-failures') {
        if (!controller.signal.aborted) {
          await updateSchedule(storage, listed.id, (entry) => ({ ...entry, paused: true, message: summary.message }));
        }
      } else {
        await updateSchedule(storage, listed.id, (entry) => ({ ...entry, message: '' }));
      }
    }
  } finally {
    busy = false;
  }
}
