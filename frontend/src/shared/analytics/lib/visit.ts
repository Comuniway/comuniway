export const IDLE_MS = 30 * 60_000;
const visitKey = 'comuniway.analytics.visit.v1';
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function randomId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (b, i) =>
      ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0'),
  ).join('');
}

export function deviceType(nav: Navigator) {
  const agent = nav.userAgent;
  if (
    /iPad|Tablet|Kindle|Silk/i.test(agent) ||
    (/Android/i.test(agent) && !/Mobile/i.test(agent)) ||
    (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
  )
    return 'tablet';
  const hints =
    'userAgentData' in nav &&
    (nav.userAgentData as { mobile?: boolean })?.mobile;
  return hints || /Android|iPhone|iPod|Mobile/i.test(agent)
    ? 'mobile'
    : 'desktop';
}

type Source = 'direct' | 'social' | 'search' | 'referral';
type Attribution = {
  source: Source;
  referrerDomain?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
};
type Identity = Attribution & { visitorId: string; sessionId: string };
export type Visit = { lastActive: number; identity: Identity };

// No arbitrary query values, free-form names, addresses, tokens or long numbers.
function campaign(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[a-z][a-z0-9_-]{0,47}$/.test(value) ||
    /[0-9]{7}|[a-z0-9]{24}|(^|[_-])(user|name|email|phone|pass(word)?|token|key|secret|sid|auth|jwt|session)([_-]|$)/.test(
      value,
    )
  )
    return;
  return value;
}

function domain(host: unknown) {
  if (
    typeof host !== 'string' ||
    host.length > 253 ||
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host) ||
    /(?:^|\.)(comuniway\.com|localhost|test|invalid|local|internal|lan|home|corp)$/.test(
      host,
    )
  )
    return;
  // Drop arbitrary subdomains in the browser. The server verifies the
  // registrable domain against the public suffix list before saving it.
  const parts = host.split('.');
  const count = /\.(co|org|com|net|ac|gov)\.[a-z]{2}$/.test(host) ? 3 : 2;
  if (parts.length >= count) return parts.slice(-count).join('.');
}

export function attribution(href: string, referrer: string): Attribution {
  const page = new URL(href);
  const from = URL.canParse(referrer) ? new URL(referrer) : undefined;
  const referrerDomain =
    from && /^https?:$/.test(from.protocol) && from.hostname !== page.hostname
      ? domain(from.hostname)
      : undefined;
  const utmSource = campaign(page.searchParams.get('utm_source'));
  const utmMedium = campaign(page.searchParams.get('utm_medium'));
  const utmCampaign = campaign(page.searchParams.get('utm_campaign'));
  const origin = utmSource || referrerDomain?.split('.')[0] || '';
  let source: Source =
    referrerDomain || utmSource || utmMedium || utmCampaign
      ? 'referral'
      : 'direct';
  if (
    /^(social|social_media|social-network|paid_social|smm)$/.test(
      utmMedium || '',
    ) ||
    /^(vk|vkontakte|telegram|twitter|facebook|instagram|tiktok|youtube|reddit|linkedin|odnoklassniki|ok|pinterest|discord|x)$/.test(
      origin,
    ) ||
    (!utmSource && referrerDomain === 't.me')
  )
    source = 'social';
  else if (
    /^(search|organic|paid_search)$/.test(utmMedium || '') ||
    /^(google|yandex|bing|duckduckgo|yahoo|baidu|ecosia|rambler)$/.test(origin)
  )
    source = 'search';
  return { source, referrerDomain, utmSource, utmMedium, utmCampaign };
}

function storedVisit(): Visit | undefined {
  const raw = window.localStorage.getItem(visitKey);
  if (!raw) return;
  const parsed = JSON.parse(raw);
  const id = parsed?.identity;
  if (
    !Number.isSafeInteger(parsed?.lastActive) ||
    !id ||
    typeof id.sessionId !== 'string' ||
    typeof id.visitorId !== 'string' ||
    id.sessionId === id.visitorId ||
    !uuid.test(id.sessionId) ||
    !uuid.test(id.visitorId) ||
    !['direct', 'social', 'search', 'referral'].includes(id.source)
  )
    return;
  // Never spread untrusted browser storage into the outgoing payload.
  return {
    lastActive: parsed.lastActive,
    identity: {
      visitorId: id.visitorId,
      sessionId: id.sessionId,
      source: id.source,
      referrerDomain: domain(id.referrerDomain),
      utmSource: campaign(id.utmSource),
      utmMedium: campaign(id.utmMedium),
      utmCampaign: campaign(id.utmCampaign),
    },
  };
}

export function touchVisit(now: number, previous?: Visit): Visit {
  let shared = previous;
  try {
    const stored = storedVisit();
    if (stored && (!shared || stored.lastActive >= shared.lastActive)) {
      shared = stored;
    }
  } catch {
    // Unavailable storage or an unreadable entry. Keep this tab's visit.
  }
  const visit: Visit = {
    lastActive: now,
    identity:
      shared && shared.lastActive <= now && now - shared.lastActive < IDLE_MS
        ? shared.identity
        : {
            visitorId: shared?.identity.visitorId ?? randomId(),
            sessionId: randomId(),
            ...(previous
              ? { source: 'direct' as const }
              : attribution(window.location.href, document.referrer)),
          },
  };
  try {
    window.localStorage.setItem(visitKey, JSON.stringify(visit));
  } catch {
    // When storage is unavailable, the caller keeps the visit in this tab.
  }
  return visit;
}
