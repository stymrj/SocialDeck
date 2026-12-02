/**
 * Finds directly downloadable Facebook videos in the JSON a Facebook page embeds in its
 * script tags. Facebook plays videos from a segmented stream, but the same data also lists
 * complete MP4 files (`browser_native_hd_url` / `browser_native_sd_url`).
 *
 * @param {string} text Script text taken from an open Facebook page.
 * @returns {{ id: string, url: string, quality: 'HD' | 'SD', sdUrl: string, posterUrl: string }[]}
 */
export function extractFacebookVideos(text) {
  if (typeof text !== 'string' || !text.includes('browser_native_')) return [];
  const decode = (literal) => {
    if (literal === 'null') return '';
    try {
      const value = JSON.parse(literal);
      return typeof value === 'string' && value.startsWith('https://') ? value : '';
    } catch {
      return '';
    }
  };
  const pathOf = (url) => {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  };

  const STRING = '"(?:[^"\\\\]|\\\\.)*"';
  const pattern = new RegExp(`"browser_native_(sd|hd)_url":(null|${STRING})`, 'g');
  const found = [];
  let current = null;
  for (const match of text.matchAll(pattern)) {
    // The two qualities of one video sit next to each other; a distant match starts a new video.
    if (!current || current[match[1]] !== undefined || match.index - current.end > 6000) {
      current = { start: match.index };
      found.push(current);
    }
    current[match[1]] = decode(match[2]);
    current.end = match.index + match[0].length;
  }

  const seen = new Set();
  const videos = [];
  for (const [index, entry] of found.entries()) {
    const url = entry.hd || entry.sd;
    if (!url || seen.has(pathOf(url))) continue;
    seen.add(pathOf(url));
    // Metadata is read only between the neighbouring videos, so it cannot come from one of them.
    const floor = index > 0 ? found[index - 1].end : 0;
    const ceiling = index + 1 < found.length ? found[index + 1].start : text.length;
    const before = text.slice(Math.max(floor, entry.start - 6000), entry.start);
    const ids = [...before.matchAll(/dash_mpd_debug\.mpd\?v=(\d+)/g)];
    const after = text.slice(entry.end, Math.min(ceiling, entry.end + 6000));
    const poster = after.match(new RegExp(`"preferred_thumbnail":\\{"image":\\{"uri":(${STRING})`));
    videos.push({
      id: ids.length ? ids[ids.length - 1][1] : '',
      url,
      quality: entry.hd ? 'HD' : 'SD',
      sdUrl: entry.hd && entry.sd ? entry.sd : '',
      posterUrl: poster ? decode(poster[1]) : '',
    });
  }
  return videos;
}
