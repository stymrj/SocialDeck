import { parseAllowedTargetUrl } from '../shared/platform-utils.js';
import { PORT_NAMES } from './config.js';

export const HTTP_STREAM_PORT = PORT_NAMES.HTTP_STREAM;

const MAX_CHUNK_BYTES = 65536;
const MAX_CONCURRENT_STREAMS = 8;

/**
 * Encodes a Uint8Array into base64 in safe slice batches.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function uint8ToBase64(bytes) {
  let binary = '';
  const sliceSize = 8192;
  for (let offset = 0; offset < bytes.length; offset += sliceSize) {
    const slice = bytes.subarray(offset, offset + sliceSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Pull-based chunked HTTP stream handler over a Chrome runtime Port.
 * Validates URLs against declared Meta/CDN host suffixes by default.
 * @param {chrome.runtime.Port} port
 * @param {typeof fetch | { fetchImpl?: typeof fetch, validateUrl?: (url: string) => URL | null }} [fetchOrOptions]
 */
export function handleHttpStream(port, fetchOrOptions = fetch) {
  if (port.name !== HTTP_STREAM_PORT) {
    port.disconnect();
    return;
  }

  const fetchImpl = typeof fetchOrOptions === 'function' ? fetchOrOptions : (fetchOrOptions?.fetchImpl ?? fetch);
  const validateUrl =
    typeof fetchOrOptions === 'function'
      ? (rawUrl) => parseAllowedTargetUrl(rawUrl)
      : (fetchOrOptions?.validateUrl ?? ((rawUrl) => parseAllowedTargetUrl(rawUrl)));

  /** @type {Map<number, { abort: AbortController, reader: ReadableStreamDefaultReader<Uint8Array> | null, pending: Uint8Array | null, reading: boolean, ready: boolean }>} */
  const streams = new Map();
  let closed = false;

  const cleanupStream = (id) => {
    const entry = streams.get(id);
    streams.delete(id);
    if (!entry) return;
    entry.abort.abort();
    if (entry.reader) {
      entry.reader.cancel().catch(() => {});
    }
  };

  const closeAll = () => {
    if (closed) return;
    closed = true;
    for (const id of [...streams.keys()]) {
      cleanupStream(id);
    }
  };

  const safePost = (payload) => {
    if (closed) return;
    try {
      port.postMessage(payload);
    } catch {
      closeAll();
      try {
        port.disconnect();
      } catch {
        // Ignore already-disconnected ports
      }
    }
  };

  const failStream = (id) => {
    cleanupStream(id);
    safePost({ id, type: 'error' });
  };

  const startRequest = async (id, req = {}) => {
    if (streams.has(id) || streams.size >= MAX_CONCURRENT_STREAMS) {
      failStream(id);
      return;
    }

    const abort = new AbortController();
    const entry = {
      abort,
      reader: null,
      pending: null,
      reading: false,
      ready: false,
    };
    streams.set(id, entry);

    try {
      const parsed = validateUrl(req.url);
      if (!parsed) {
        throw new Error('Blocked or invalid target URL');
      }

      const response = await fetchImpl(parsed.href, {
        method: req.method ?? 'GET',
        headers: req.headers,
        body: req.body,
        credentials: req.credentials ?? 'omit',
        signal: abort.signal,
      });

      if (closed || streams.get(id) !== entry) {
        if (response.body) {
          await response.body.cancel().catch(() => {});
        }
        return;
      }

      entry.reader = response.body ? response.body.getReader() : null;
      entry.ready = true;

      safePost({
        id,
        type: 'headers',
        statusCode: response.status,
        headers: Object.fromEntries(response.headers),
      });
    } catch {
      if (streams.get(id) === entry) {
        failStream(id);
      }
    }
  };

  const pullChunk = async (id) => {
    const entry = streams.get(id);
    if (!entry || entry.reading) return;

    if (!entry.ready) {
      failStream(id);
      return;
    }

    entry.reading = true;
    try {
      if (!entry.pending?.length) {
        const result = entry.reader ? await entry.reader.read() : { done: true, value: undefined };
        if (closed || streams.get(id) !== entry) return;
        if (result.done) {
          streams.delete(id);
          safePost({ id, type: 'end' });
          return;
        }
        entry.pending = result.value;
      }

      const slice = entry.pending.subarray(0, MAX_CHUNK_BYTES);
      entry.pending = entry.pending.subarray(slice.length);
      safePost({ id, type: 'chunk', data: uint8ToBase64(slice) });
    } catch {
      if (streams.get(id) === entry) {
        failStream(id);
      }
    } finally {
      entry.reading = false;
    }
  };

  port.onMessage.addListener((message) => {
    if (closed || !Number.isSafeInteger(message?.id) || message.id <= 0) return;

    if (message.type === 'request') {
      void startRequest(message.id, message.request ?? {});
    } else if (message.type === 'pull') {
      void pullChunk(message.id);
    } else if (message.type === 'cancel') {
      cleanupStream(message.id);
    }
  });

  port.onDisconnect.addListener(closeAll);
}
