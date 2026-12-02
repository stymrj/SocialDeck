import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_TYPES, STORAGE_KEYS } from '../background/config.js';
import { handleInternalMessage } from '../background/message-router.js';

test('GET_OPEN_SOCIAL_TABS annotates platform for matching tabs', async () => {
  const res = await handleInternalMessage(
    { type: MESSAGE_TYPES.GET_OPEN_SOCIAL_TABS },
    {},
    {
      tabsApi: {
        query: async () => [
          { id: 10, windowId: 1, active: true, title: 'Feed', url: 'https://www.instagram.com/' },
          { id: 11, windowId: 1, active: false, title: 'Threads', url: 'https://www.threads.com/' },
        ],
      },
    },
  );

  assert.equal(res.ok, true);
  assert.equal(res.tabs.length, 2);
  assert.equal(res.tabs[0].platform, 'instagram');
  assert.equal(res.tabs[1].platform, 'threads');
});

test('SCAN_TAB rejects unsupported domains and persists valid snapshots', async () => {
  const bad = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB, tabId: 5 },
    {},
    {
      tabsApi: {
        get: async () => ({ id: 5, url: 'https://example.org/' }),
      },
    },
  );
  assert.equal(bad.ok, false);

  let stored = null;
  const fakeSnap = {
    platform: 'threads',
    title: 'Profile',
    url: 'https://www.threads.com/@test',
    mediaItems: [],
    postLinks: [],
    scannedAt: '2026-12-02T10:00:00.000Z',
  };
  const good = await handleInternalMessage(
    { type: MESSAGE_TYPES.SCAN_TAB, tabId: 6 },
    {},
    {
      tabsApi: {
        get: async () => ({ id: 6, url: 'https://www.threads.com/@test' }),
      },
      scriptingApi: {
        executeScript: async () => [{ result: fakeSnap }],
      },
      storageApi: {
        get: async () => ({ [STORAGE_KEYS.SCAN_HISTORY]: [] }),
        set: async (obj) => {
          stored = obj;
        },
      },
    },
  );

  assert.equal(good.ok, true);
  assert.deepEqual(good.snapshot, fakeSnap);
  assert.deepEqual(stored[STORAGE_KEYS.LAST_SCAN], fakeSnap);
  assert.equal(stored[STORAGE_KEYS.SCAN_HISTORY].length, 1);
  assert.equal(stored[STORAGE_KEYS.SCAN_HISTORY][0].platform, 'threads');
});

test('DOWNLOAD_MEDIA blocks external URLs and allows Meta CDN URLs', async () => {
  const blocked = await handleInternalMessage(
    { type: MESSAGE_TYPES.DOWNLOAD_MEDIA, url: 'https://evil.example/payload.exe' },
    {},
    {},
  );
  assert.equal(blocked.ok, false);

  let downloadArgs = null;
  const ok = await handleInternalMessage(
    {
      type: MESSAGE_TYPES.DOWNLOAD_MEDIA,
      url: 'https://scontent.cdninstagram.com/v/photo.webp',
      filename: 'IG Post: 01',
      kind: 'image',
    },
    {},
    {
      downloadsApi: {
        download: async (opts) => {
          downloadArgs = opts;
          return 99;
        },
      },
    },
  );

  assert.equal(ok.ok, true);
  assert.equal(ok.downloadId, 99);
  assert.equal(downloadArgs.filename, 'socialdeck/IG-Post-01.webp');
});

test('INSPECT_URL_HEADERS enforces host allowlist and returns headers', async () => {
  const blocked = await handleInternalMessage(
    { type: MESSAGE_TYPES.INSPECT_URL_HEADERS, url: 'https://example.com/' },
    {},
    {},
  );
  assert.equal(blocked.ok, false);

  const ok = await handleInternalMessage(
    { type: MESSAGE_TYPES.INSPECT_URL_HEADERS, url: 'https://scontent.fbcdn.net/test.jpg', method: 'HEAD' },
    {},
    {
      fetchImpl: async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } }),
    },
  );

  assert.equal(ok.ok, true);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers['content-type'], 'image/jpeg');
});

test('unknown message action returns ok=false error', async () => {
  const res = await handleInternalMessage({ type: 'NON_EXISTENT' }, {}, {});
  assert.equal(res.ok, false);
});
