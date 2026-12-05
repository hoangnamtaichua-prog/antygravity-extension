export interface UrlPrescreenResult {
  allowed: boolean;
  reason?: string;
}

const RESTRICTED_SCHEMES = [
  'chrome:',
  'chrome-extension:',
  'chrome-search:',
  'chrome-devtools:',
  'devtools:',
  'edge:',
  'about:',
  'view-source:',
  'file:',
  'javascript:',
  'data:',
  'vbscript:'
];

export const DEFAULT_BLOCKLIST_PATTERNS: string[] = [
  'accounts.google.com/signin',
  'paypal.com',
  'stripe.com/payments',
  'checkout.',
  'bank',
  '1password.com',
  'bitwarden.com'
];

/**
 * Checks whether a URL is safe for agent navigation or attachment.
 * Blocks internal browser schemes, local file URLs, script URLs, and user-configured blocklist rules.
 */
export function prescreenUrl(rawUrl: string, userBlocklist: string[] = []): UrlPrescreenResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Empty URL is not allowed.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { allowed: false, reason: `Invalid URL: ${trimmed}` };
  }

  const lowerProtocol = parsed.protocol.toLowerCase();
  if (RESTRICTED_SCHEMES.includes(lowerProtocol)) {
    return {
      allowed: false,
      reason: `Scheme "${lowerProtocol}" is restricted for browser automation.`
    };
  }

  if (lowerProtocol !== 'http:' && lowerProtocol !== 'https:') {
    return {
      allowed: false,
      reason: `Unsupported URL scheme "${lowerProtocol}". Only http: and https: are permitted.`
    };
  }

  const normalized = `${parsed.hostname.toLowerCase()}${parsed.pathname.toLowerCase()}`;
  const fullLower = parsed.toString().toLowerCase();

  for (const rawPattern of userBlocklist) {
    const pattern = rawPattern.trim().toLowerCase();
    if (!pattern) continue;
    if (pattern.startsWith('/') && pattern.endsWith('/') && pattern.length > 2) {
      try {
        const regex = new RegExp(pattern.slice(1, -1), 'i');
        if (regex.test(fullLower)) {
          return {
            allowed: false,
            reason: `URL matched blocklist pattern ${rawPattern}.`
          };
        }
      } catch {
        // Ignore invalid regex patterns and fall back to substring match
      }
    }
    if (normalized.includes(pattern) || fullLower.includes(pattern)) {
      return {
        allowed: false,
        reason: `URL matched blocklist entry "${rawPattern}".`
      };
    }
  }

  return { allowed: true };
}

/**
 * Detects whether a user-blocklist entry is a hard safety block vs an empty line.
 */
export function normalizeBlocklist(entries: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of entries) {
    const cleaned = item.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}
