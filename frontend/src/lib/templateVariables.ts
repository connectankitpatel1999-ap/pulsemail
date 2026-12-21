export const CORE_VARIABLE_DEFS: Array<{
  key: string;
  label: string;
  defaultFallback: string;
  sampleValue: string;
  placeholder: string;
}> = [
  {
    key: 'first_name',
    label: 'First Name',
    defaultFallback: 'there',
    sampleValue: 'Alex',
    placeholder: 'e.g. there, Friend, Partner',
  },
  {
    key: 'name',
    label: 'Full Name',
    defaultFallback: 'there',
    sampleValue: 'Alex Morgan',
    placeholder: 'e.g. there, Valued Customer',
  },
  {
    key: 'company',
    label: 'Company Name',
    defaultFallback: 'your company',
    sampleValue: 'Acme Studio',
    placeholder: 'e.g. your company, your team',
  },
  {
    key: 'company_name',
    label: 'Company Name (Alias)',
    defaultFallback: 'your company',
    sampleValue: 'Acme Studio',
    placeholder: 'e.g. your company, your team',
  },
  {
    key: 'last_name',
    label: 'Last Name',
    defaultFallback: '',
    sampleValue: 'Morgan',
    placeholder: 'Optional fallback (blank if none)',
  },
];

export const RESERVED_VARIABLE_KEYS = new Set(['unsubscribe_url', 'unsubscribe']);
const TOKEN_REGEX =
  /\{\{\s*([a-zA-Z0-9_.-]+(?:\s+[a-zA-Z0-9_.-]+)*)\s*(?:\|([^}]*))?\s*\}\}|\{\$([a-zA-Z0-9_.-]+)\}/g;

export function normalizeVariableKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_.]/g, '')
    .replace(/^_+|_+$/g, '');
}

export function extractTemplateVariablesWithFallbacks(
  ...parts: Array<string | null | undefined>
): Array<{ key: string; fallback: string }> {
  const map = new Map<string, string>();
  for (const part of parts) {
    if (!part) continue;
    const regex = new RegExp(TOKEN_REGEX.source, 'g');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(part)) !== null) {
      const rawKey = (match[1] || match[3] || '').trim();
      const key = normalizeVariableKey(rawKey);
      if (!key || RESERVED_VARIABLE_KEYS.has(key)) continue;
      const fallback = match[2] !== undefined ? match[2].trim() : '';
      if (!map.has(key) || (fallback && !map.get(key))) {
        map.set(key, fallback);
      }
    }
  }
  return Array.from(map.entries()).map(([key, fallback]) => ({ key, fallback }));
}

export function buildVariableToken(key: string, fallback?: string): string {
  const cleanKey = normalizeVariableKey(key);
  const cleanFallback = (fallback || '').trim();
  return cleanFallback ? `{{${cleanKey}|${cleanFallback}}}` : `{{${cleanKey}}}`;
}

export function applyVariablesToText(
  text: string,
  fallbacks: Record<string, string>,
  removedKeys?: Set<string>
): string {
  if (!text) return text;
  const normalizedFallbacks = new Map<string, string>();
  for (const [k, v] of Object.entries(fallbacks)) {
    const norm = normalizeVariableKey(k);
    if (norm && !RESERVED_VARIABLE_KEYS.has(norm)) {
      normalizedFallbacks.set(norm, v.trim());
    }
  }

  return text.replace(
    TOKEN_REGEX,
    (full, doubleKey?: string, existingFallback?: string, dollarKey?: string) => {
      const rawKey = (doubleKey || dollarKey || '').trim();
      const norm = normalizeVariableKey(rawKey);
      if (!norm || RESERVED_VARIABLE_KEYS.has(norm)) return full;
      if (removedKeys?.has(norm)) return '';
      if (normalizedFallbacks.has(norm)) {
        const nextFallback = normalizedFallbacks.get(norm) || '';
        return nextFallback ? `{{${norm}|${nextFallback}}}` : `{{${norm}}}`;
      }
      if (existingFallback !== undefined && existingFallback.trim()) {
        return `{{${norm}|${existingFallback.trim()}}}`;
      }
      return `{{${norm}}}`;
    }
  );
}

export function resolvePreviewWithVariables(
  text: string,
  sampleValues: Record<string, string>,
  fallbacks: Record<string, string>
): string {
  if (!text) return '';
  return text.replace(
    TOKEN_REGEX,
    (full, doubleKey?: string, inlineFallback?: string, dollarKey?: string) => {
      const rawKey = (doubleKey || dollarKey || '').trim();
      const norm = normalizeVariableKey(rawKey);
      if (!norm) return full;
      if (norm === 'unsubscribe_url' || norm === 'unsubscribe') {
        return 'https://example.local/api/unsubscribe/sample-token';
      }
      const direct = sampleValues[rawKey] ?? sampleValues[norm];
      if (direct && direct.trim()) return direct.trim();

      const aliasLookup: Record<string, string[]> = {
        name: ['name', 'full_name', 'first_name'],
        full_name: ['full_name', 'name', 'first_name'],
        first_name: ['first_name', 'name', 'full_name'],
        firstname: ['first_name', 'name'],
        company_name: ['company_name', 'company'],
        companyname: ['company_name', 'company'],
        company: ['company', 'company_name'],
      };
      for (const alias of aliasLookup[norm] || []) {
        const val = sampleValues[alias];
        if (val && val.trim()) return val.trim();
      }

      const assigned = fallbacks[rawKey] ?? fallbacks[norm];
      if (assigned && assigned.trim()) return assigned.trim();
      if (inlineFallback && inlineFallback.trim()) return inlineFallback.trim();

      const core = CORE_VARIABLE_DEFS.find((c) => c.key === norm);
      return core?.defaultFallback ?? '';
    }
  );
}
