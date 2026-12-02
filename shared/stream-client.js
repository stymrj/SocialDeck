import { PORT_NAMES } from '../background/config.js';

/**
 * Streams a URL through the background service worker's pull-based HTTP stream port.
 * Used by the Network & Stream Diagnostic Inspector inside the extension dashboard.
 * @param {string} url
 * @param {object} [options]
 * @param {string} [options.method='GET']
 * @param {'omit' | 'include'} [options.credentials='omit']
 * @returns {Promise<{ statusCode: number, headers: Record<string, string>, totalBytes: number, chunkCount: number, previewBytes: Uint8Array }>}
 */
export function runStreamDiagnostic(url, { method = 'GET', credentials = 'omit' } = {}) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: PORT_NAMES.HTTP_STREAM });
    const requestId = 1;
    let statusCode = 0;
    let headers = {};
    let totalBytes = 0;
    let chunkCount = 0;
    const previewChunks = [];
    let previewLen = 0;
    let settled = false;

    const finishError = (msg) => {
      if (settled) return;
      settled = true;
      try {
        port.disconnect();
      } catch {
        // Ignore
      }
      reject(new Error(msg));
    };

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      try {
        port.disconnect();
      } catch {
        // Ignore
      }
      const previewBytes = new Uint8Array(previewLen);
      let offset = 0;
      for (const chunk of previewChunks) {
        previewBytes.set(chunk, offset);
        offset += chunk.length;
      }
      resolve({ statusCode, headers, totalBytes, chunkCount, previewBytes });
    };

    port.onDisconnect.addListener(() => {
      if (!settled) finishError('Stream port disconnected unexpectedly.');
    });

    port.onMessage.addListener((msg) => {
      if (msg.id !== requestId) return;

      if (msg.type === 'headers') {
        statusCode = msg.statusCode;
        headers = msg.headers ?? {};
        port.postMessage({ id: requestId, type: 'pull' });
      } else if (msg.type === 'chunk') {
        const binary = atob(msg.data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        chunkCount += 1;
        totalBytes += bytes.length;
        if (previewLen < 4096) {
          const take = bytes.subarray(0, 4096 - previewLen);
          previewChunks.push(take);
          previewLen += take.length;
        }
        port.postMessage({ id: requestId, type: 'pull' });
      } else if (msg.type === 'end') {
        finishSuccess();
      } else if (msg.type === 'error') {
        finishError('Blocked URL or network failure during stream inspection.');
      }
    });

    port.postMessage({
      id: requestId,
      type: 'request',
      request: { url, method, credentials },
    });
  });
}
