/**
 * Self-contained DOM inspector injected on-demand via chrome.scripting.executeScript
 * ONLY when the user explicitly requests a scan of a Facebook, Instagram, or Threads tab.
 * Read-only: never mutates page DOM or injects UI onto host pages. A deep scan scrolls the
 * page to load more of the feed and then restores the original scroll position.
 * @param {{ deep?: boolean, steps?: number }} [options]
 */
export async function extractPageSnapshot(options) {
  const deep = Boolean(options?.deep);
  const steps = Math.max(1, Math.min(12, Number(options?.steps) || 6));
  const MAX_MEDIA = deep ? 200 : 80;
  const MAX_POSTS = deep ? 120 : 40;
  const host = location.hostname.toLowerCase();

  let platform = 'unknown';
  if (host === 'facebook.com' || host.endsWith('.facebook.com')) platform = 'facebook';
  else if (host === 'instagram.com' || host.endsWith('.instagram.com')) platform = 'instagram';
  else if (/(^|\.)threads\.(com|net)$/.test(host)) platform = 'threads';

  const getMeta = (attr, value) =>
    document.querySelector(`meta[${attr}="${value}"]`)?.getAttribute('content')?.trim() ?? '';

  const ogTitle = getMeta('property', 'og:title') || getMeta('name', 'title');
  const ogDesc = getMeta('property', 'og:description') || getMeta('name', 'description');
  const ogImage = getMeta('property', 'og:image');
  const heading = document.querySelector('h1')?.innerText?.trim() ?? '';

  const mediaItems = [];
  const seenMedia = new Set();
  const postLinks = [];
  const seenLinks = new Set();

  // CDN URLs differ only by signature/size params for the same asset, so de-duplicate on the path.
  const mediaKey = (url) => {
    try {
      const parsed = new URL(url);
      return parsed.hostname.replace(/^[^.]+\./, '') + parsed.pathname;
    } catch {
      return url;
    }
  };

  const addMedia = (item) => {
    if (!item?.url || mediaItems.length >= MAX_MEDIA) return;
    const key = `${item.kind}:${mediaKey(item.url)}`;
    if (seenMedia.has(key)) return;
    seenMedia.add(key);
    mediaItems.push(item);
  };

  const bestImageSource = (img) => {
    let best = img.currentSrc || img.getAttribute('src') || '';
    let bestWidth = 0;
    const srcset = img.getAttribute('srcset') || '';
    for (const candidate of srcset.split(',')) {
      const [candidateUrl, descriptor] = candidate.trim().split(/\s+/);
      const width = Number.parseInt(descriptor, 10) || 0;
      if (candidateUrl && width > bestWidth) {
        bestWidth = width;
        best = candidateUrl;
      }
    }
    try {
      return { url: new URL(best, location.href).href, srcsetWidth: bestWidth };
    } catch {
      return { url: '', srcsetWidth: 0 };
    }
  };

  const postUrlPattern = /\/(p|reel|reels|tv|posts|videos|permalink|photo|post)\b|\/story\.php|\/watch\/|\/permalink\.php|[?&]story_fbid=/i;

  const findPostUrl = (node) => {
    const anchor = node.closest('a[href]') || node.closest('article')?.querySelector('a[href*="/p/"], a[href*="/reel/"], a[href*="/post/"], a[href*="/posts/"]');
    if (!anchor) return '';
    try {
      const abs = new URL(anchor.getAttribute('href'), location.href).href;
      return postUrlPattern.test(abs) ? abs : '';
    } catch {
      return '';
    }
  };

  const collect = () => {
    for (const img of document.querySelectorAll('img')) {
      if (mediaItems.length >= MAX_MEDIA) break;
      const { url, srcsetWidth } = bestImageSource(img);
      if (!url.startsWith('https://')) continue;
      const naturalW = img.naturalWidth || 0;
      const naturalH = img.naturalHeight || 0;
      const shownW = img.clientWidth || img.width || 0;
      const shownH = img.clientHeight || img.height || 0;
      const w = Math.max(naturalW, srcsetWidth, shownW);
      const h = naturalW && naturalH ? Math.round((w / naturalW) * naturalH) : shownH;
      // Skip avatars-in-chrome, emoji, reaction sprites and tracking pixels.
      if ((w > 0 && w < 96) || (h > 0 && h < 96)) continue;
      if (w === 0 && h === 0 && !img.complete) continue;
      addMedia({
        kind: 'image',
        url,
        posterUrl: '',
        alt: (img.getAttribute('alt') || '').trim().slice(0, 180),
        width: w,
        height: h,
        isBlobStream: false,
        source: 'img',
        postUrl: findPostUrl(img),
      });
    }

    for (const video of document.querySelectorAll('video')) {
      if (mediaItems.length >= MAX_MEDIA) break;
      const srcAttr = video.currentSrc || video.getAttribute('src') || video.querySelector('source')?.getAttribute('src') || '';
      const poster = video.getAttribute('poster') || '';
      const isBlob = srcAttr.startsWith('blob:');
      const directUrl = !isBlob && srcAttr.startsWith('https://') ? srcAttr : '';
      const posterUrl = poster.startsWith('https://') ? poster : '';
      const postUrl = findPostUrl(video);
      const url = directUrl || posterUrl || postUrl;
      if (!url) continue;
      addMedia({
        kind: 'video',
        url,
        posterUrl,
        alt: directUrl ? 'Video' : 'Streamed video (the site serves it in pieces, so only the cover and post link can be saved)',
        width: video.videoWidth || video.clientWidth || 0,
        height: video.videoHeight || video.clientHeight || 0,
        isBlobStream: !directUrl,
        source: 'video',
        postUrl,
      });
    }

    for (const anchor of document.querySelectorAll('a[href]')) {
      if (postLinks.length >= MAX_POSTS) break;
      let absUrl = '';
      try {
        const parsed = new URL(anchor.getAttribute('href'), location.href);
        parsed.hash = '';
        absUrl = parsed.href;
      } catch {
        continue;
      }
      if (!absUrl.startsWith('https://') || seenLinks.has(absUrl)) continue;
      if (!postUrlPattern.test(absUrl)) continue;

      seenLinks.add(absUrl);
      const article = anchor.closest('article');
      const thumb = anchor.querySelector('img');
      const rawSnippet =
        article?.innerText?.trim() ||
        anchor.getAttribute('aria-label')?.trim() ||
        thumb?.getAttribute('alt')?.trim() ||
        anchor.innerText?.trim() ||
        '';
      const snippet = rawSnippet.replace(/\s+/g, ' ').slice(0, 220);
      const thumbUrl = thumb ? bestImageSource(thumb).url : '';

      postLinks.push({
        url: absUrl,
        snippet: snippet || absUrl,
        previewUrl: thumbUrl.startsWith('https://') ? thumbUrl : '',
      });
    }
  };

  collect();

  if (deep) {
    const startX = window.scrollX;
    const startY = window.scrollY;
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let i = 0; i < steps; i++) {
      if (mediaItems.length >= MAX_MEDIA && postLinks.length >= MAX_POSTS) break;
      window.scrollBy(0, Math.max(600, window.innerHeight * 1.5));
      await pause(650);
      collect();
    }
    window.scrollTo(startX, startY);
  }

  if (mediaItems.length === 0 && ogImage && ogImage.startsWith('https://')) {
    addMedia({
      kind: 'image',
      url: ogImage,
      posterUrl: '',
      alt: ogTitle || document.title || 'Preview image',
      width: 0,
      height: 0,
      isBlobStream: false,
      source: 'meta',
      postUrl: '',
    });
  }

  return {
    platform,
    title: document.title || ogTitle || location.hostname,
    url: location.href,
    profileHint: heading || ogTitle || '',
    description: ogDesc.slice(0, 280),
    coverUrl: ogImage.startsWith('https://') ? ogImage : '',
    mediaItems,
    postLinks,
    deep,
    scannedAt: new Date().toISOString(),
  };
}

/**
 * Self-contained, read-only. Returns the text of the page's script tags that describe
 * videos, so the extension can find complete MP4 files for streamed videos.
 */
export function collectVideoScriptText() {
  const MAX_CHARS = 6_000_000;
  let out = '';
  for (const script of document.scripts) {
    const text = script.textContent || '';
    if (!text.includes('browser_native_') && !text.includes('video_versions')) continue;
    out += `${text}\n`;
    if (out.length >= MAX_CHARS) break;
  }
  return out.slice(0, MAX_CHARS);
}
