/**
 * Paced batch runner for account tools. Pure logic: the caller injects the action,
 * the clock and the random source, so it can be unit-tested without a browser.
 */

export const PACE_PRESETS = Object.freeze({
  safe: Object.freeze({ id: 'safe', label: 'Safe', minMs: 8000, maxMs: 15000, breakEvery: 25, breakMs: 300000 }),
  normal: Object.freeze({ id: 'normal', label: 'Normal', minMs: 4000, maxMs: 8000, breakEvery: 40, breakMs: 120000 }),
  fast: Object.freeze({ id: 'fast', label: 'Fast', minMs: 1500, maxMs: 3000, breakEvery: 60, breakMs: 60000 }),
});

/** Thrown by an action when the whole run must stop (signed out, rate limited, checkpoint). */
export class FatalToolError extends Error {
  constructor(message, code = 'fatal') {
    super(message);
    this.name = 'FatalToolError';
    this.code = code;
    this.fatal = true;
  }
}

/** Resolves after `ms`, or early (with false) when the signal aborts. */
export function abortableSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Rough upper bound for how long a run takes, used for the confirm dialog. */
export function estimateDurationMs(count, pace) {
  if (count <= 1) return 0;
  const gaps = count - 1;
  const breaks = pace.breakEvery > 0 ? Math.floor(gaps / pace.breakEvery) : 0;
  return Math.round(gaps * ((pace.minMs + pace.maxMs) / 2) + breaks * pace.breakMs);
}

/**
 * Runs `perform` on each item with a random delay between items and a longer break
 * every `pace.breakEvery` items. Stops on abort, on a fatal error, or after
 * `maxConsecutiveFailures` failures in a row.
 *
 * @param {object} options
 * @param {object[]} options.items
 * @param {(item: object) => Promise<void>} options.perform
 * @param {{ minMs: number, maxMs: number, breakEvery: number, breakMs: number }} options.pace
 * @param {boolean} [options.dryRun] Walk the list without calling `perform`.
 * @param {AbortSignal} [options.signal]
 * @param {(event: object) => void} [options.onEvent]
 * @param {(ms: number, signal?: AbortSignal) => Promise<boolean>} [options.sleep]
 * @param {() => number} [options.random]
 * @param {number} [options.maxConsecutiveFailures=3]
 * @returns {Promise<{ done: number, failed: number, total: number, reason: 'completed' | 'stopped' | 'fatal' | 'too-many-failures', message: string }>}
 */
export async function runBatch({
  items,
  perform,
  pace,
  dryRun = false,
  signal,
  onEvent = () => {},
  sleep = abortableSleep,
  random = Math.random,
  maxConsecutiveFailures = 3,
}) {
  const total = items.length;
  let done = 0;
  let failed = 0;
  let consecutive = 0;
  const finish = (reason, message = '') => {
    const summary = { done, failed, total, reason, message };
    onEvent({ type: 'finish', ...summary });
    return summary;
  };

  for (let index = 0; index < total; index++) {
    if (signal?.aborted) return finish('stopped');
    const item = items[index];
    onEvent({ type: 'start', item, index, total });

    try {
      const result = dryRun ? undefined : await perform(item);
      done += 1;
      consecutive = 0;
      onEvent({ type: 'success', item, index, total, done, failed, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Action failed.';
      failed += 1;
      consecutive += 1;
      onEvent({ type: 'failure', item, index, total, done, failed, message, fatal: Boolean(error?.fatal) });
      if (error?.fatal) return finish('fatal', message);
      if (consecutive >= maxConsecutiveFailures) {
        return finish('too-many-failures', `Stopped after ${consecutive} failures in a row. Last error: ${message}`);
      }
    }

    if (index === total - 1) break;

    const processed = index + 1;
    const isBreak = pace.breakEvery > 0 && processed % pace.breakEvery === 0;
    const waitMs = isBreak
      ? pace.breakMs
      : Math.round(pace.minMs + random() * Math.max(0, pace.maxMs - pace.minMs));
    onEvent({ type: 'wait', waitMs, isBreak, index, total });
    const completed = await sleep(waitMs, signal);
    if (!completed) return finish('stopped');
  }

  return finish('completed');
}
