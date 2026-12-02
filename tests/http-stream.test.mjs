import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleHttpStream, HTTP_STREAM_PORT } from '../background/http-stream.js';
import { parseAllowedTargetUrl } from '../shared/platform-utils.js';

function createFixture(fetchImpl, options = {}) {
  const sent = [];
  let onMessageListener = null;
  let onDisconnectListener = null;

  const port = {
    name: HTTP_STREAM_PORT,
    postMessage: (msg) => sent.push(msg),
    disconnect: () => onDisconnectListener?.(),
    onMessage: {
      addListener: (fn) => {
        onMessageListener = fn;
      },
    },
    onDisconnect: {
      addListener: (fn) => {
        onDisconnectListener = fn;
      },
    },
  };

  handleHttpStream(port, {
    fetchImpl,
    validateUrl: options.validateUrl ?? ((u) => parseAllowedTargetUrl(u)),
  });

  return {
    port,
    sent,
    send: (msg) => onMessageListener(msg),
    disconnect: () => onDisconnectListener(),
  };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

const makeOpenMsg = (id = 1, url = 'https://scontent.fbcdn.net/v/media.jpg') => ({
  id,
  type: 'request',
  request: {
    url,
    method: 'GET',
    headers: { Range: 'bytes=0-100' },
    credentials: 'omit',
  },
});

test('disconnects unknown channel names without initiating any fetch', () => {
  let disconnected = false;
  handleHttpStream(
    {
      name: 'unknown-port',
      disconnect() {
        disconnected = true;
      },
    },
    () => {
      throw new Error('Must not call fetch');
    },
  );
  assert.equal(disconnected, true);
});

test('aborts fetch and cancels reader if port throws during postMessage', async () => {
  let abortSignal = null;
  let canceled = false;
  const f = createFixture(async (_url, init) => {
    abortSignal = init.signal;
    return new Response(
      new ReadableStream({
        cancel() {
          canceled = true;
        },
      }),
    );
  });

  f.port.postMessage = () => {
    throw new Error('Port closed');
  };

  f.send(makeOpenMsg());
  await tick();

  assert.equal(abortSignal.aborted, true);
  assert.equal(canceled, true);
});

test('forwards headers lazily and only reads body on pull', async () => {
  let capturedReq = null;
  let pullCount = 0;

  const f = createFixture(async (url, init) => {
    capturedReq = { url, ...init };
    return new Response(
      new ReadableStream(
        {
          pull(controller) {
            pullCount += 1;
            controller.enqueue(new Uint8Array([1, 127, 255]));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      ),
      { status: 206, headers: { 'content-range': 'bytes 0-2/10' } },
    );
  });

  f.send(makeOpenMsg());
  await tick();

  assert.equal(capturedReq.headers.Range, 'bytes=0-100');
  assert.equal(pullCount, 0);
  assert.equal(f.sent[0].type, 'headers');
  assert.equal(f.sent[0].statusCode, 206);
  assert.equal(f.sent[0].headers['content-range'], 'bytes 0-2/10');

  f.send({ id: 1, type: 'pull' });
  await tick();
  assert.equal(f.sent[1].type, 'chunk');
  assert.deepEqual([...Buffer.from(f.sent[1].data, 'base64')], [1, 127, 255]);

  f.send({ id: 1, type: 'pull' });
  await tick();
  assert.equal(f.sent.at(-1).type, 'end');
  f.disconnect();
});

test('splits oversized payloads into <= 65536 byte chunks', async () => {
  let pullCount = 0;
  const f = createFixture(async () =>
    new Response(
      new ReadableStream(
        {
          pull(controller) {
            pullCount += 1;
            controller.enqueue(new Uint8Array(150000).fill(42));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      ),
    ),
  );

  f.send(makeOpenMsg());
  await tick();

  for (let i = 0; i < 3; i++) {
    f.send({ id: 1, type: 'pull' });
    await tick();
  }

  const chunks = f.sent.filter((m) => m.type === 'chunk');
  assert.equal(chunks.length, 3);
  assert.equal(pullCount, 1);
  const totalBytes = chunks.reduce((sum, c) => sum + Buffer.from(c.data, 'base64').length, 0);
  assert.equal(totalBytes, 150000);
  assert.ok(chunks.every((c) => Buffer.from(c.data, 'base64').length <= 65536));
  f.disconnect();
});

test('cancel aborts pending fetch and ignores late response', async () => {
  let resolveFetch;
  let signal;
  let canceled = 0;

  const f = createFixture((_url, init) => {
    signal = init.signal;
    return new Promise((resolve) => {
      resolveFetch = resolve;
    });
  });

  f.send(makeOpenMsg());
  f.send({ id: 1, type: 'cancel' });
  assert.equal(signal.aborted, true);

  resolveFetch(
    new Response(
      new ReadableStream({
        cancel() {
          canceled += 1;
        },
      }),
    ),
  );
  await tick();

  assert.equal(f.sent.length, 0);
  assert.equal(canceled, 1);
  f.disconnect();
});

test('body stream errors emit error rather than end', async () => {
  const f = createFixture(async () =>
    new Response(
      new ReadableStream(
        {
          pull(controller) {
            controller.error(new Error('stream broken'));
          },
        },
        { highWaterMark: 0 },
      ),
    ),
  );

  f.send(makeOpenMsg());
  await tick();
  f.send({ id: 1, type: 'pull' });
  await tick();

  assert.deepEqual(f.sent.at(-1), { id: 1, type: 'error' });
  f.disconnect();
});

test('blocks non-allowlisted URLs, file URLs, and duplicate active stream IDs', async () => {
  let fetchCalls = 0;
  let signal;
  const f = createFixture((_url, init) => {
    fetchCalls += 1;
    signal = init.signal;
    return new Promise(() => {});
  });

  f.send(makeOpenMsg(1, 'https://evil.example/steal'));
  await tick();
  f.send(makeOpenMsg(2, 'file:///C:/Windows/win.ini'));
  await tick();
  assert.equal(fetchCalls, 0);

  f.send(makeOpenMsg(3, 'https://www.instagram.com/api/v1/test'));
  f.send(makeOpenMsg(3, 'https://www.instagram.com/api/v1/test'));
  assert.equal(fetchCalls, 1);
  assert.equal(signal.aborted, true);
  assert.equal(f.sent.at(-1).type, 'error');
  f.disconnect();
});

test('preserves HTTP error responses without leaking internal exception messages', async () => {
  const f = createFixture(async (url) => {
    if (url.includes('fail')) {
      throw new Error('https://secret.internal/?token=topsecret');
    }
    return new Response('Forbidden', { status: 403 });
  });

  f.send(makeOpenMsg(1, 'https://scontent.cdninstagram.com/ok.jpg'));
  f.send(makeOpenMsg(2, 'https://scontent.cdninstagram.com/fail.jpg'));
  await tick();

  assert.equal(f.sent.find((m) => m.id === 1).statusCode, 403);
  assert.deepEqual(f.sent.find((m) => m.id === 2), { id: 2, type: 'error' });
  assert.ok(!JSON.stringify(f.sent).includes('topsecret'));
  f.disconnect();
});

test('pull before headers fails and aborts request', async () => {
  let signal;
  let resolveFetch;
  const f = createFixture((_url, init) => {
    signal = init.signal;
    return new Promise((resolve) => {
      resolveFetch = resolve;
    });
  });

  f.send(makeOpenMsg());
  f.send({ id: 1, type: 'pull' });
  await tick();

  assert.deepEqual(f.sent, [{ id: 1, type: 'error' }]);
  assert.equal(signal.aborted, true);

  resolveFetch(new Response('late'));
  await tick();
  assert.equal(f.sent.length, 1);
  f.disconnect();
});
