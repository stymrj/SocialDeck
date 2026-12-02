import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeHashtags,
  detectPlatformFromUrl,
  formatBytes,
  parseAllowedTargetUrl,
  sanitizeFilename,
  splitIntoThreads,
} from '../shared/platform-utils.js';

test('detectPlatformFromUrl identifies exact domains and subdomains without lookalike bypasses', () => {
  assert.equal(detectPlatformFromUrl('https://www.facebook.com/groups/123'), 'facebook');
  assert.equal(detectPlatformFromUrl('https://m.facebook.com/story.php'), 'facebook');
  assert.equal(detectPlatformFromUrl('https://www.instagram.com/reel/abc'), 'instagram');
  assert.equal(detectPlatformFromUrl('https://www.threads.com/@user/post/1'), 'threads');

  assert.equal(detectPlatformFromUrl('https://notfacebook.com/'), null);
  assert.equal(detectPlatformFromUrl('https://facebook.com.attacker.tld/'), null);
  assert.equal(detectPlatformFromUrl('chrome://extensions/'), null);
  assert.equal(detectPlatformFromUrl('not a url'), null);
});

test('parseAllowedTargetUrl allows HTTPS Meta/CDN domains and blocks others', () => {
  assert.ok(parseAllowedTargetUrl('https://scontent.fbcdn.net/v/t1/pic.jpg'));
  assert.ok(parseAllowedTargetUrl('https://scontent-iad3-1.cdninstagram.com/v/t51/vid.mp4'));
  assert.equal(parseAllowedTargetUrl('http://www.facebook.com/'), null);
  assert.equal(parseAllowedTargetUrl('https://example.com/file.jpg'), null);
  assert.equal(parseAllowedTargetUrl('javascript:alert(1)'), null);
});

test('splitIntoThreads handles short text, empty text, and long multi-post splits', () => {
  assert.deepEqual(splitIntoThreads('   '), []);
  assert.deepEqual(splitIntoThreads('Hello Threads!', 500), ['Hello Threads!']);

  const longParagraph = Array.from({ length: 120 }, (_, i) => `Sentence number ${i + 1} explains workflow steps.`).join(' ');
  const parts = splitIntoThreads(longParagraph, 500);
  assert.ok(parts.length > 5);
  assert.ok(parts.every((part) => part.length <= 500));
  assert.ok(parts[0].endsWith(`1/${parts.length}`));
  assert.ok(parts.at(-1).endsWith(`${parts.length}/${parts.length}`));
});

test('analyzeHashtags deduplicates hashtags case-insensitively', () => {
  const result = analyzeHashtags('Launch day #Design #design #WebDev #workflow_2026');
  assert.equal(result.total, 4);
  assert.equal(result.unique, 3);
  assert.deepEqual(result.tags, ['#Design', '#WebDev', '#workflow_2026']);
});

test('formatBytes and sanitizeFilename produce clean outputs', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(sanitizeFilename('My Reel: <2026>? /v1'), 'My-Reel-2026-v1');
  assert.equal(sanitizeFilename('***', 'fallback'), 'fallback');
});
