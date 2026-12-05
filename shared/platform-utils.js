/**
 * Shared platform metadata, URL validation, and text utilities for SocialDeck.
 */

export const ALLOWED_MEDIA_HOST_SUFFIXES = Object.freeze([
  'facebook.com',
  'instagram.com',
  'threads.com',
  'threads.net',
  'fbcdn.net',
  'cdninstagram.com',
]);

export const SOCIAL_TAB_PATTERNS = Object.freeze([
  'https://*.facebook.com/*',
  'https://*.instagram.com/*',
  'https://*.threads.com/*',
  'https://*.threads.net/*',
]);

export const PLATFORM_META = Object.freeze({
  facebook: Object.freeze({
    id: 'facebook',
    label: 'Facebook',
    shortLabel: 'FB',
    homeUrl: 'https://www.facebook.com/',
    cookieUrl: 'https://www.facebook.com/',
    hostSuffixes: Object.freeze(['facebook.com']),
    charLimit: 63206,
    hashtagLimit: 30,
  }),
  instagram: Object.freeze({
    id: 'instagram',
    label: 'Instagram',
    shortLabel: 'IG',
    homeUrl: 'https://www.instagram.com/',
    cookieUrl: 'https://www.instagram.com/',
    hostSuffixes: Object.freeze(['instagram.com']),
    charLimit: 2200,
    hashtagLimit: 30,
  }),
  threads: Object.freeze({
    id: 'threads',
    label: 'Threads',
    shortLabel: 'TH',
    homeUrl: 'https://www.threads.com/',
    cookieUrl: 'https://www.threads.com/',
    hostSuffixes: Object.freeze(['threads.com', 'threads.net']),
    charLimit: 500,
    hashtagLimit: 10,
  }),
});

/**
 * Checks whether a hostname equals or is a subdomain of an allowed suffix.
 * @param {string} hostname
 * @param {readonly string[]} allowedSuffixes
 * @returns {boolean}
 */
export function isAllowedDomainHost(hostname, allowedSuffixes = ALLOWED_MEDIA_HOST_SUFFIXES) {
  if (typeof hostname !== 'string' || !hostname) return false;
  const normalized = hostname.toLowerCase().replace(/\.+$/, '');
  return allowedSuffixes.some((suffix) => {
    const cleanSuffix = suffix.toLowerCase();
    return normalized === cleanSuffix || normalized.endsWith(`.${cleanSuffix}`);
  });
}

/**
 * Detects which supported social platform a URL belongs to.
 * @param {string | undefined | null} urlString
 * @returns {'facebook' | 'instagram' | 'threads' | null}
 */
export function detectPlatformFromUrl(urlString) {
  if (typeof urlString !== 'string' || !urlString) return null;
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    for (const meta of Object.values(PLATFORM_META)) {
      if (isAllowedDomainHost(parsed.hostname, meta.hostSuffixes)) {
        return meta.id;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates that a fetch/stream target uses HTTPS (or HTTP when explicitly allowed)
 * and points to one of the declared Meta / CDN host suffixes.
 * @param {string} urlString
 * @param {object} [options]
 * @param {readonly string[]} [options.allowedSuffixes]
 * @param {boolean} [options.allowHttp]
 * @returns {URL | null}
 */
export function parseAllowedTargetUrl(
  urlString,
  { allowedSuffixes = ALLOWED_MEDIA_HOST_SUFFIXES, allowHttp = false } = {},
) {
  if (typeof urlString !== 'string' || !urlString) return null;
  try {
    const parsed = new URL(urlString);
    const allowedProtocols = allowHttp ? ['https:', 'http:'] : ['https:'];
    if (!allowedProtocols.includes(parsed.protocol)) return null;
    if (allowedSuffixes && !isAllowedDomainHost(parsed.hostname, allowedSuffixes)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Splits long text into numbered posts fitting within maxLength (for Threads).
 * Preserves paragraphs/words where possible and guarantees every chunk <= maxLength.
 * @param {string} rawText
 * @param {number} [maxLength=500]
 * @returns {string[]}
 */
export function splitIntoThreads(rawText, maxLength = 500) {
  const normalized = String(rawText ?? '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= maxLength) return [normalized];

  // Reserve room for " 12/12" suffix; iterate once if chunk count hits >=10 or >=100
  let estimatedDigits = 1;
  for (let pass = 0; pass < 3; pass++) {
    const suffixReserve = 2 + estimatedDigits * 2 + 1; // e.g. "\n99/99"
    const bodyLimit = Math.max(20, maxLength - suffixReserve);
    const rawChunks = sliceTextByBoundaries(normalized, bodyLimit);
    const neededDigits = String(rawChunks.length).length;
    if (neededDigits <= estimatedDigits || rawChunks.length === 1) {
      if (rawChunks.length === 1 && rawChunks[0].length <= maxLength) {
        return rawChunks;
      }
      const total = rawChunks.length;
      return rawChunks.map((chunk, index) => `${chunk} ${index + 1}/${total}`.slice(0, maxLength));
    }
    estimatedDigits = neededDigits;
  }

  const fallback = sliceTextByBoundaries(normalized, Math.max(20, maxLength - 10));
  return fallback.map((chunk, index) => `${chunk} ${index + 1}/${fallback.length}`.slice(0, maxLength));
}

function sliceTextByBoundaries(text, limit) {
  const chunks = [];
  let remaining = text.trim();

  while (remaining.length > limit) {
    const window = remaining.slice(0, limit + 1);
    let splitAt = window.lastIndexOf('\n\n');
    if (splitAt < Math.floor(limit * 0.4)) {
      splitAt = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '));
      if (splitAt >= Math.floor(limit * 0.4)) splitAt += 1;
    }
    if (splitAt < Math.floor(limit * 0.4)) {
      splitAt = window.lastIndexOf('\n');
    }
    if (splitAt < Math.floor(limit * 0.3)) {
      splitAt = window.lastIndexOf(' ');
    }
    if (splitAt <= 0 || splitAt > limit) {
      splitAt = limit;
    }

    const piece = remaining.slice(0, splitAt).trim();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

/**
 * Counts unique or total #hashtags in a caption.
 * @param {string} text
 * @returns {{ total: number, unique: number, tags: string[] }}
 */
export function analyzeHashtags(text) {
  const matches = String(text ?? '').match(/#[\p{L}\p{N}_]+/gu) ?? [];
  const lowerUnique = [];
  const seen = new Set();
  for (const tag of matches) {
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      lowerUnique.push(tag);
    }
  }
  return { total: matches.length, unique: lowerUnique.length, tags: lowerUnique };
}

/**
 * Formats a byte count into a readable string.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
  const val = num / 1024 ** exp;
  return `${exp === 0 ? val : val.toFixed(1)} ${units[exp]}`;
}

/**
 * Sanitizes a filename for chrome.downloads.download.
 * @param {string} name
 * @param {string} [fallback='asset']
 * @returns {string}
 */
export function sanitizeFilename(name, fallback = 'asset') {
  const cleaned = String(name ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

/**
 * Turns "@name", "instagram.com/name" or a full link into an https URL.
 * A bare @username opens on the platform passed alongside it (Instagram by default).
 */
export function normalizeSocialInput(raw, platform = 'instagram') {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text)) return text.replace(/^http:/i, 'https:');
  if (/^@?[\w.]{1,40}$/.test(text)) {
    const handle = text.replace(/^@/, '');
    const home = (PLATFORM_META[platform] ?? PLATFORM_META.instagram).homeUrl;
    return platform === 'threads' ? `${home}@${handle}` : `${home}${handle}`;
  }
  return `https://${text.replace(/^\/+/, '')}`;
}

/**
 * Resolves user input (link, bare host or @username) to a supported social URL.
 * @returns {{ url: string, platform: string } | null}
 */
export function resolveSocialTarget(raw, platform) {
  const parsed = parseAllowedTargetUrl(normalizeSocialInput(raw, platform));
  const detected = detectPlatformFromUrl(parsed?.href);
  return parsed && detected ? { url: parsed.href, platform: detected } : null;
}
