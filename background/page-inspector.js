/**
 * Self-contained DOM inspector injected on-demand via chrome.scripting.executeScript
 * ONLY when the user explicitly requests a scan of a Facebook, Instagram, or Threads tab.
 * Read-only: never mutates page DOM or injects UI onto host pages.
 */
export function extractPageSnapshot() {
  const MAX_MEDIA = 60;
  const MAX_POSTS = 30;
  const host = location.hostname.toLowerCase();

  let platform = 'unknown';
  if (host === 'facebook.com' || host.endsWith('.facebook.com')) platform = 'facebook';
  else if (host === 'instagram.com' || host.endsWith('.instagram.com')) platform = 'instagram';
  else if (host === 'threads.com' || host.endsWith('.threads.com')) platform = 'threads';

  const getMeta = (attr, value) =>
    document.querySelector(`meta[${attr}="${value}"]`)?.getAttribute('content')?.trim() ?? '';

  const ogTitle = getMeta('property', 'og:title') || getMeta('name', 'title');
  const ogDesc = getMeta('property', 'og:description') || getMeta('name', 'description');
  const ogImage = getMeta('property', 'og:image');
  const heading = document.querySelector('h1')?.innerText?.trim() ?? '';

  const mediaItems = [];
  const seenMedia = new Set();

  const addMedia = (item) => {
    if (!item?.url || seenMedia.has(item.url) || mediaItems.length >= MAX_MEDIA) return;
    seenMedia.add(item.url);
    mediaItems.push(item);
  };

  if (ogImage && ogImage.startsWith('https://')) {
    addMedia({
      kind: 'image',
      url: ogImage,
      posterUrl: '',
      alt: ogTitle || document.title || 'Preview image',
      width: 0,
      height: 0,
      isBlobStream: false,
      source: 'meta',
    });
  }

  for (const img of document.querySelectorAll('img')) {
    if (mediaItems.length >= MAX_MEDIA) break;
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (!src.startsWith('https://')) continue;
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    // Skip tiny UI icons / reaction sprites when dimensions are known
    if ((w > 0 && w < 96) || (h > 0 && h < 96)) continue;
    addMedia({
      kind: 'image',
      url: src,
      posterUrl: '',
      alt: (img.getAttribute('alt') || '').trim().slice(0, 180),
      width: w,
      height: h,
      isBlobStream: false,
      source: 'img',
    });
  }

  for (const video of document.querySelectorAll('video')) {
    if (mediaItems.length >= MAX_MEDIA) break;
    const srcAttr = video.currentSrc || video.getAttribute('src') || video.querySelector('source')?.getAttribute('src') || '';
    const poster = video.getAttribute('poster') || '';
    const isBlob = srcAttr.startsWith('blob:');
    const bestUrl = !isBlob && srcAttr.startsWith('https://') ? srcAttr : poster.startsWith('https://') ? poster : '';
    if (!bestUrl && !isBlob) continue;
    addMedia({
      kind: 'video',
      url: bestUrl || srcAttr,
      posterUrl: poster.startsWith('https://') ? poster : '',
      alt: isBlob ? 'Video stream preview (MSE blob stream — poster/reference saved)' : 'Video asset',
      width: video.videoWidth || video.clientWidth || 0,
      height: video.videoHeight || video.clientHeight || 0,
      isBlobStream: isBlob,
      source: 'video',
    });
  }

  const postLinks = [];
  const seenLinks = new Set();
  const postUrlPattern = /\/(p|reel|reels|tv|posts|videos|permalink|photo|post)\b|\/story\.php|\/watch\//i;

  for (const anchor of document.querySelectorAll('a[href]')) {
    if (postLinks.length >= MAX_POSTS) break;
    let absUrl = '';
    try {
      absUrl = new URL(anchor.getAttribute('href'), location.href).href;
    } catch {
      continue;
    }
    if (!absUrl.startsWith('https://') || seenLinks.has(absUrl)) continue;
    if (!postUrlPattern.test(absUrl)) continue;

    seenLinks.add(absUrl);
    const article = anchor.closest('article');
    const rawSnippet =
      article?.innerText?.trim() ||
      anchor.getAttribute('aria-label')?.trim() ||
      anchor.innerText?.trim() ||
      '';
    const snippet = rawSnippet.replace(/\s+/g, ' ').slice(0, 220);

    postLinks.push({
      url: absUrl,
      snippet: snippet || absUrl,
    });
  }

  return {
    platform,
    title: document.title || ogTitle || location.hostname,
    url: location.href,
    profileHint: heading || ogTitle || '',
    description: ogDesc.slice(0, 280),
    mediaItems,
    postLinks,
    scannedAt: new Date().toISOString(),
  };
}
