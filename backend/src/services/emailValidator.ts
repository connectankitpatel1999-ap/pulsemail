import dns from 'node:dns/promises';

export type EmailValidationStatus = 'deliverable' | 'risky' | 'undeliverable';
export type DnsMxState =
  | 'valid'
  | 'no_mx_has_a'
  | 'null_mx'
  | 'nxdomain'
  | 'timeout'
  | 'skipped';

export interface EmailValidationResult {
  email: string;
  normalized: string;
  domain: string;
  status: EmailValidationStatus;
  reason: string;
  checks: {
    syntax: boolean;
    dnsMx: DnsMxState;
    disposable: boolean;
    roleBased: boolean;
    suppressed: boolean;
  };
  mxProvider?: string;
  suggestion?: string;
}

export interface EmailValidationSummary {
  total: number;
  uniqueCount: number;
  duplicateCount: number;
  deliverable: number;
  risky: number;
  undeliverable: number;
  disposableCount: number;
  roleBasedCount: number;
  typoCount: number;
  suspiciousCount: number;
  suppressedCount: number;
}

const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '20minutemail.com',
  '33mail.com',
  'anonbox.net',
  'burnermail.io',
  'discard.email',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.net',
  'guerrillamail.org',
  'harakirimail.com',
  'inboxbear.com',
  'incognitomail.org',
  'jetable.org',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailnesia.com',
  'mintemail.com',
  'mohmal.com',
  'moakt.com',
  'mytemp.email',
  'nada.email',
  'sharklasers.com',
  'spam4.me',
  'spambox.us',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.net',
  'tempmailo.com',
  'throwawaymail.com',
  'trashmail.com',
  'trashmail.me',
  'trashmail.net',
  'wegwerfmail.de',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

const ROLE_PREFIXES = new Set([
  'abuse',
  'admin',
  'administrator',
  'billing',
  'compliance',
  'contact',
  'help',
  'hostmaster',
  'info',
  'jobs',
  'legal',
  'marketing',
  'no-reply',
  'noreply',
  'office',
  'postmaster',
  'privacy',
  'root',
  'sales',
  'security',
  'support',
  'sysadmin',
  'team',
  'webmaster',
]);

const DOMAIN_TYPOS: Record<string, string> = {
  'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.om': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yhoo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'yahoo.co': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmil.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outloo.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'iclod.com': 'icloud.com',
  'icloud.con': 'icloud.com',
  'protonmal.com': 'protonmail.com',
  'protonmail.con': 'protonmail.com',
};

const RESERVED_TEST_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'fake.com',
  'invalid.com',
  'domain.com',
]);

const FAKE_LOCAL_RE =
  /^(?:fake|test|testing|tester|dummy|sample|example|nobody|noemail|nonexistent|doesnotexist|invalid|null|void|none|asdf|asdfgh|qwerty|zxcv|abcd|1234\d*|aaa+|xxx+|zzz+)(?:[._-]?(?:user|email|mail|account|test|fake|dummy))*\d*$/i;

export function detectSuspiciousUsername(localPart: string): string | undefined {
  const clean = localPart.split('+')[0].trim();
  if (!clean) return undefined;
  if (FAKE_LOCAL_RE.test(clean)) {
    return 'Placeholder or fake-looking username — mailbox likely does not exist';
  }
  if (/(.)\1{4,}/.test(clean)) {
    return 'Repeated-character username pattern looks synthetic';
  }
  if (clean.length >= 10 && /^[a-z0-9._-]+$/i.test(clean) && !/[aeiouy]/i.test(clean)) {
    return 'Random consonant-only username looks synthetic';
  }
  return undefined;
}

export interface DomainMailCheck {
  dnsMx: DnsMxState;
  mxProvider?: string;
  reason?: string;
}

export function isReservedTestDomain(domain: string): boolean {
  const lower = domain.toLowerCase();
  return (
    RESERVED_TEST_DOMAINS.has(lower) ||
    lower.endsWith('.local') ||
    lower.endsWith('.test') ||
    lower.endsWith('.invalid') ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.example')
  );
}

export function detectMxProvider(mxExchange: string): string {
  const host = mxExchange.toLowerCase();
  if (host.includes('google.com') || host.includes('googlemail.com')) {
    return 'Google Workspace / Gmail';
  }
  if (host.includes('protection.outlook.com') || host.includes('olc.protection.outlook')) {
    return 'Microsoft 365 / Outlook';
  }
  if (host.includes('yahoodns.net')) return 'Yahoo Mail';
  if (host.includes('zoho.')) return 'Zoho Mail';
  if (host.includes('protonmail.ch') || host.includes('proton.ch')) return 'Proton Mail';
  if (host.includes('messagingengine.com')) return 'Fastmail';
  if (host.includes('mimecast.com')) return 'Mimecast';
  if (host.includes('pphosted.com')) return 'Proofpoint';
  if (host.includes('icloud.com') || host.includes('mail.icloud')) return 'Apple iCloud';
  if (host.includes('secureserver.net')) return 'GoDaddy';
  if (host.includes('amazonses.com')) return 'Amazon SES';
  return host;
}

export function checkEmailSyntaxAndMetadata(rawInput: string): {
  normalized: string;
  localPart: string;
  domain: string;
  syntaxValid: boolean;
  syntaxError?: string;
  disposable: boolean;
  roleBased: boolean;
  suspiciousReason?: string;
  suggestion?: string;
} {
  const angle = rawInput.match(/<([^>]+)>/);
  const normalized = (angle ? angle[1] : rawInput).trim().toLowerCase();

  if (!normalized) {
    return {
      normalized,
      localPart: '',
      domain: '',
      syntaxValid: false,
      syntaxError: 'Empty email address',
      disposable: false,
      roleBased: false,
    };
  }

  if (normalized.length > 254) {
    return {
      normalized,
      localPart: '',
      domain: '',
      syntaxValid: false,
      syntaxError: 'Email exceeds 254 character maximum',
      disposable: false,
      roleBased: false,
    };
  }

  if (/\s/.test(normalized)) {
    return {
      normalized,
      localPart: '',
      domain: '',
      syntaxValid: false,
      syntaxError: 'Email contains whitespace',
      disposable: false,
      roleBased: false,
    };
  }

  const atParts = normalized.split('@');
  if (atParts.length !== 2) {
    return {
      normalized,
      localPart: '',
      domain: '',
      syntaxValid: false,
      syntaxError: 'Missing or duplicate @ symbol',
      disposable: false,
      roleBased: false,
    };
  }

  const [localPart, domain] = atParts;

  if (!localPart || localPart.length > 64) {
    return {
      normalized,
      localPart,
      domain,
      syntaxValid: false,
      syntaxError: 'Username part before @ must be 1–64 characters',
      disposable: false,
      roleBased: false,
    };
  }

  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return {
      normalized,
      localPart,
      domain,
      syntaxValid: false,
      syntaxError: 'Invalid leading, trailing, or consecutive dots before @',
      disposable: false,
      roleBased: false,
    };
  }

  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(localPart)) {
    return {
      normalized,
      localPart,
      domain,
      syntaxValid: false,
      syntaxError: 'Invalid characters before @',
      disposable: false,
      roleBased: false,
    };
  }

  if (!domain || !domain.includes('.') || domain.includes('..')) {
    return {
      normalized,
      localPart,
      domain,
      syntaxValid: false,
      syntaxError: 'Domain name is incomplete',
      disposable: false,
      roleBased: false,
    };
  }

  const labels = domain.split('.');
  const invalidLabel = labels.some(
    (label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
  );
  const tld = labels[labels.length - 1];
  if (invalidLabel || !/^[a-z]{2,}$/i.test(tld)) {
    return {
      normalized,
      localPart,
      domain,
      syntaxValid: false,
      syntaxError: 'Invalid domain or top-level domain',
      disposable: false,
      roleBased: false,
    };
  }

  const disposable = DISPOSABLE_DOMAINS.has(domain);
  const baseLocal = localPart.split('+')[0];
  const roleBased = ROLE_PREFIXES.has(baseLocal);
  const suspiciousReason = detectSuspiciousUsername(localPart);
  const suggestedDomain = DOMAIN_TYPOS[domain];
  const suggestion = suggestedDomain ? `${localPart}@${suggestedDomain}` : undefined;

  return {
    normalized,
    localPart,
    domain,
    syntaxValid: true,
    disposable,
    roleBased,
    suspiciousReason,
    suggestion,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DNS_TIMEOUT')), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

let cachedPublicResolver: dns.Resolver | null = null;
const DOMAIN_CACHE_TTL_MS = 10 * 60 * 1000;
const domainResultCache = new Map<string, { expiresAt: number; result: DomainMailCheck }>();

function getPublicResolver(): dns.Resolver {
  if (!cachedPublicResolver) {
    cachedPublicResolver = new dns.Resolver({ timeout: 1400, tries: 1 });
    // Put Google DNS first so networks throttling 1.1.1.1 UDP 53 don't stall
    cachedPublicResolver.setServers(['8.8.8.8', '8.8.4.4', '1.1.1.1']);
  }
  return cachedPublicResolver;
}

async function resolveViaDoh(domain: string): Promise<DomainMailCheck | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const res = await fetch(
      `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`,
      { signal: controller.signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      Status?: number;
      Answer?: Array<{ type: number; data: string }>;
    };
    if (data.Status === 3) {
      return { dnsMx: 'nxdomain', reason: 'Domain does not exist in DNS' };
    }
    const mxAnswers = (data.Answer || []).filter((a) => a.type === 15);
    if (mxAnswers.length > 0) {
      if (mxAnswers.length === 1 && /^0\s+\.$/.test(mxAnswers[0].data.trim())) {
        return {
          dnsMx: 'null_mx',
          reason: 'Domain publishes Null MX (explicitly does not accept email)',
        };
      }
      const parsed = mxAnswers
        .map((a) => {
          const parts = a.data.trim().split(/\s+/);
          return {
            priority: Number(parts[0]) || 10,
            exchange: (parts[1] || '').replace(/\.$/, ''),
          };
        })
        .sort((a, b) => a.priority - b.priority);
      const primary = parsed.find((p) => p.exchange && p.exchange !== '.');
      if (primary) {
        return { dnsMx: 'valid', mxProvider: detectMxProvider(primary.exchange) };
      }
      return { dnsMx: 'null_mx', reason: 'Domain does not publish a reachable mail server' };
    }

    const aRes = await fetch(
      `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=A`,
      { signal: controller.signal }
    );
    if (aRes.ok) {
      const aData = (await aRes.json()) as { Status?: number; Answer?: Array<{ type: number }> };
      if (aData.Status === 0 && (aData.Answer || []).some((a) => a.type === 1)) {
        return { dnsMx: 'no_mx_has_a', reason: 'No MX records found (domain only has A record)' };
      }
    }
    return { dnsMx: 'nxdomain', reason: 'Domain has no MX or mail A records' };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveMxWithFallback(domain: string, timeoutMs: number) {
  const servers = dns.getServers();
  const skipLocalCares =
    servers.length === 1 && (servers[0] === '127.0.0.1' || servers[0] === '::1');

  if (!skipLocalCares) {
    try {
      return await withTimeout(dns.resolveMx(domain), timeoutMs);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const msg = (err as Error)?.message;
      if (code !== 'ECONNREFUSED' && code !== 'ETIMEOUT' && msg !== 'DNS_TIMEOUT') {
        throw err;
      }
    }
  }

  return withTimeout(getPublicResolver().resolveMx(domain), timeoutMs);
}

async function resolve4WithFallback(domain: string, timeoutMs: number) {
  const servers = dns.getServers();
  const skipLocalCares =
    servers.length === 1 && (servers[0] === '127.0.0.1' || servers[0] === '::1');

  if (!skipLocalCares) {
    try {
      return await withTimeout(dns.resolve4(domain), timeoutMs);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const msg = (err as Error)?.message;
      if (code !== 'ECONNREFUSED' && code !== 'ETIMEOUT' && msg !== 'DNS_TIMEOUT') {
        throw err;
      }
    }
  }

  return withTimeout(getPublicResolver().resolve4(domain), timeoutMs);
}

export async function lookupDomainMailCapabilities(
  domain: string,
  timeoutMs = 2000
): Promise<DomainMailCheck> {
  const key = domain.toLowerCase();
  const cached = domainResultCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  if (isReservedTestDomain(key)) {
    const res: DomainMailCheck = {
      dnsMx: 'null_mx',
      reason: 'Reserved or non-deliverable test domain',
    };
    domainResultCache.set(key, { expiresAt: Date.now() + DOMAIN_CACHE_TTL_MS, result: res });
    return res;
  }

  const finish = (result: DomainMailCheck) => {
    if (result.dnsMx !== 'timeout') {
      domainResultCache.set(key, { expiresAt: Date.now() + DOMAIN_CACHE_TTL_MS, result });
    }
    return result;
  };

  try {
    const mxRecords = await resolveMxWithFallback(key, timeoutMs);
    if (!mxRecords || mxRecords.length === 0) {
      return finish({ dnsMx: 'no_mx_has_a', reason: 'No MX records returned' });
    }

    if (
      mxRecords.length === 1 &&
      (!mxRecords[0].exchange || mxRecords[0].exchange === '.' || mxRecords[0].exchange.trim() === '')
    ) {
      return finish({
        dnsMx: 'null_mx',
        reason: 'Domain publishes Null MX (explicitly does not accept email)',
      });
    }

    const sorted = [...mxRecords].sort((a, b) => a.priority - b.priority);
    const primary = sorted.find((r) => r.exchange && r.exchange !== '.');
    if (!primary) {
      return finish({
        dnsMx: 'null_mx',
        reason: 'Domain does not publish a reachable mail server',
      });
    }

    return finish({
      dnsMx: 'valid',
      mxProvider: detectMxProvider(primary.exchange),
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    const msg = (err as Error)?.message;
    if (msg === 'DNS_TIMEOUT' || code === 'ETIMEOUT' || code === 'ECONNREFUSED') {
      const dohResult = await resolveViaDoh(key);
      if (dohResult) return finish(dohResult);
      return { dnsMx: 'timeout', reason: 'DNS lookup timed out' };
    }
    if (code === 'ENOTFOUND') {
      return finish({ dnsMx: 'nxdomain', reason: 'Domain does not exist in DNS' });
    }
    if (code === 'ENODATA') {
      try {
        const aRecords = await resolve4WithFallback(key, timeoutMs);
        if (aRecords.length > 0) {
          return finish({
            dnsMx: 'no_mx_has_a',
            reason: 'No MX records found (domain only has A record)',
          });
        }
      } catch {
        // Fall through
      }
      return finish({ dnsMx: 'nxdomain', reason: 'Domain has no MX or mail A records' });
    }
    const dohResult = await resolveViaDoh(key);
    if (dohResult) return finish(dohResult);
    return { dnsMx: 'timeout', reason: 'DNS check temporarily unavailable' };
  }
}

export async function validateEmailList(
  rawEmails: string[],
  options: {
    checkDns?: boolean;
    suppressedEmails?: Set<string>;
    domainResolver?: (domain: string) => Promise<DomainMailCheck>;
  } = {}
): Promise<{
  summary: EmailValidationSummary;
  results: EmailValidationResult[];
}> {
  const checkDns = options.checkDns !== false;
  const suppressedSet = options.suppressedEmails ?? new Set<string>();
  const resolver = options.domainResolver ?? lookupDomainMailCapabilities;

  const total = rawEmails.length;
  const seen = new Set<string>();
  let duplicateCount = 0;

  const parsedEntries: Array<{
    original: string;
    meta: ReturnType<typeof checkEmailSyntaxAndMetadata>;
  }> = [];

  for (const item of rawEmails) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const meta = checkEmailSyntaxAndMetadata(trimmed);
    const dedupeKey = meta.normalized || trimmed.toLowerCase();
    if (seen.has(dedupeKey)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(dedupeKey);
    parsedEntries.push({ original: trimmed, meta });
  }

  const domainCache = new Map<string, DomainMailCheck>();
  if (checkDns) {
    const uniqueDomains = Array.from(
      new Set(
        parsedEntries
          .filter((entry) => entry.meta.syntaxValid && !entry.meta.suggestion)
          .map((entry) => entry.meta.domain)
      )
    );

    const CONCURRENCY = 20;
    for (let i = 0; i < uniqueDomains.length; i += CONCURRENCY) {
      const batch = uniqueDomains.slice(i, i + CONCURRENCY);
      const resolved = await Promise.all(
        batch.map(async (domain) => [domain, await resolver(domain)] as const)
      );
      for (const [domain, result] of resolved) {
        domainCache.set(domain, result);
      }
    }
  }

  let deliverable = 0;
  let risky = 0;
  let undeliverable = 0;
  let disposableCount = 0;
  let roleBasedCount = 0;
  let typoCount = 0;
  let suspiciousCount = 0;
  let suppressedCount = 0;

  const results: EmailValidationResult[] = parsedEntries.map(({ original, meta }) => {
    const suppressed = suppressedSet.has(meta.normalized);
    if (suppressed) suppressedCount += 1;
    if (meta.disposable) disposableCount += 1;
    if (meta.roleBased) roleBasedCount += 1;
    if (meta.suggestion) typoCount += 1;
    if (meta.suspiciousReason) suspiciousCount += 1;

    if (!meta.syntaxValid) {
      undeliverable += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'undeliverable',
        reason: meta.syntaxError || 'Invalid email syntax',
        checks: {
          syntax: false,
          dnsMx: 'skipped',
          disposable: false,
          roleBased: false,
          suppressed,
        },
      };
    }

    if (meta.suggestion) {
      risky += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'risky',
        reason: `Possible domain typo — did you mean ${meta.suggestion}?`,
        checks: {
          syntax: true,
          dnsMx: 'skipped',
          disposable: meta.disposable,
          roleBased: meta.roleBased,
          suppressed,
        },
        suggestion: meta.suggestion,
      };
    }

    const dnsResult: DomainMailCheck = checkDns
      ? domainCache.get(meta.domain) ?? { dnsMx: 'skipped' }
      : { dnsMx: 'skipped' };

    if (dnsResult.dnsMx === 'nxdomain' || dnsResult.dnsMx === 'null_mx') {
      undeliverable += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'undeliverable',
        reason: dnsResult.reason || 'Domain cannot receive email',
        checks: {
          syntax: true,
          dnsMx: dnsResult.dnsMx,
          disposable: meta.disposable,
          roleBased: meta.roleBased,
          suppressed,
        },
      };
    }

    if (suppressed) {
      undeliverable += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'undeliverable',
        reason: 'Address is on your PulseMail Suppression List',
        checks: {
          syntax: true,
          dnsMx: dnsResult.dnsMx,
          disposable: meta.disposable,
          roleBased: meta.roleBased,
          suppressed: true,
        },
        mxProvider: dnsResult.mxProvider,
      };
    }

    if (meta.disposable) {
      risky += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'risky',
        reason: 'Disposable / temporary email provider detected',
        checks: {
          syntax: true,
          dnsMx: dnsResult.dnsMx,
          disposable: true,
          roleBased: meta.roleBased,
          suppressed: false,
        },
        mxProvider: dnsResult.mxProvider,
      };
    }

    if (meta.suspiciousReason) {
      risky += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'risky',
        reason: meta.suspiciousReason,
        checks: {
          syntax: true,
          dnsMx: dnsResult.dnsMx,
          disposable: false,
          roleBased: meta.roleBased,
          suppressed: false,
        },
        mxProvider: dnsResult.mxProvider,
      };
    }

    if (dnsResult.dnsMx === 'no_mx_has_a' || dnsResult.dnsMx === 'timeout') {
      risky += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'risky',
        reason: dnsResult.reason || 'Mail server verification uncertain',
        checks: {
          syntax: true,
          dnsMx: dnsResult.dnsMx,
          disposable: false,
          roleBased: meta.roleBased,
          suppressed: false,
        },
        mxProvider: dnsResult.mxProvider,
      };
    }

    if (meta.roleBased) {
      risky += 1;
      return {
        email: original,
        normalized: meta.normalized,
        domain: meta.domain,
        status: 'risky',
        reason: 'Role-based shared inbox (e.g. info@, admin@, noreply@)',
        checks: {
          syntax: true,
          dnsMx: dnsResult.dnsMx,
          disposable: false,
          roleBased: true,
          suppressed: false,
        },
        mxProvider: dnsResult.mxProvider,
      };
    }

    deliverable += 1;
    return {
      email: original,
      normalized: meta.normalized,
      domain: meta.domain,
      status: 'deliverable',
      reason:
        dnsResult.dnsMx === 'valid'
          ? `Syntax & active MX verified (${dnsResult.mxProvider || 'verified'}); individual inbox not probed`
          : 'Valid syntax',
      checks: {
        syntax: true,
        dnsMx: dnsResult.dnsMx,
        disposable: false,
        roleBased: false,
        suppressed: false,
      },
      mxProvider: dnsResult.mxProvider,
    };
  });

  return {
    summary: {
      total,
      uniqueCount: results.length,
      duplicateCount,
      deliverable,
      risky,
      undeliverable,
      disposableCount,
      roleBasedCount,
      typoCount,
      suspiciousCount,
      suppressedCount,
    },
    results,
  };
}
