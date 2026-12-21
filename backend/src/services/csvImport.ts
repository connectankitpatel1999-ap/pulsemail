import { parse } from 'csv-parse/sync';
import { checkEmailSyntaxAndMetadata } from './emailValidator';

export interface ColumnMapping {
  email: string;
  firstName?: string;
  lastName?: string;
  company?: string;
}

export interface ParsedContactRow {
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  customData: Record<string, string>;
}

export interface CsvParseResult {
  headers: string[];
  suggestedMapping: ColumnMapping;
  totalRows: number;
  validContacts: ParsedContactRow[];
  duplicateCount: number;
  invalidRows: Array<{ rowNumber: number; email: string; reason: string }>;
}

export function isValidEmail(email: string): boolean {
  return checkEmailSyntaxAndMetadata(email).syntaxValid;
}

const FULL_NAME_HEADERS = new Set(['name', 'full_name', 'contact_name']);

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export function inferColumnMapping(headers: string[]): ColumnMapping {
  const findMatch = (candidates: string[]): string | undefined => {
    for (const candidate of candidates) {
      const hit = headers.find((h) => normalizeHeader(h) === candidate);
      if (hit) return hit;
    }
    return undefined;
  };

  return {
    email: findMatch(['email', 'email_address', 'e_mail', 'mail']) || headers[0] || 'email',
    firstName: findMatch([
      'first_name',
      'firstname',
      'first',
      'given_name',
      'name',
      'full_name',
      'contact_name',
    ]),
    lastName: findMatch(['last_name', 'lastname', 'last', 'surname', 'family_name']),
    company: findMatch([
      'company',
      'company_name',
      'companyname',
      'organization',
      'org',
      'business_name',
    ]),
  };
}

export function parseAndValidateCsv(
  csvContent: string,
  explicitMapping?: Partial<ColumnMapping>
): CsvParseResult {
  const records = parse(csvContent, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
  }) as Record<string, string>[];

  const headers = records.length > 0 ? Object.keys(records[0]) : [];
  const inferred = inferColumnMapping(headers);
  const mapping: ColumnMapping = {
    email: explicitMapping?.email || inferred.email,
    firstName: explicitMapping?.firstName !== undefined ? explicitMapping.firstName : inferred.firstName,
    lastName: explicitMapping?.lastName !== undefined ? explicitMapping.lastName : inferred.lastName,
    company: explicitMapping?.company !== undefined ? explicitMapping.company : inferred.company,
  };

  const seenEmails = new Set<string>();
  const validContacts: ParsedContactRow[] = [];
  const invalidRows: Array<{ rowNumber: number; email: string; reason: string }> = [];
  let duplicateCount = 0;

  const mappedColumns = new Set(
    [mapping.email, mapping.firstName, mapping.lastName, mapping.company].filter(
      (v): v is string => Boolean(v)
    )
  );

  records.forEach((row, idx) => {
    const rowNumber = idx + 2; // 1-based + header row
    const rawEmail = (row[mapping.email] ?? '').trim().toLowerCase();

    if (!rawEmail) {
      invalidRows.push({ rowNumber, email: '', reason: 'Missing email address' });
      return;
    }

    const syntaxCheck = checkEmailSyntaxAndMetadata(rawEmail);
    if (!syntaxCheck.syntaxValid) {
      invalidRows.push({
        rowNumber,
        email: rawEmail,
        reason: syntaxCheck.syntaxError || 'Invalid email syntax',
      });
      return;
    }

    if (seenEmails.has(rawEmail)) {
      duplicateCount += 1;
      return;
    }

    seenEmails.add(rawEmail);

    const customData: Record<string, string> = {};
    for (const [col, val] of Object.entries(row)) {
      if (!mappedColumns.has(col) && val !== undefined && val !== '') {
        customData[col] = String(val);
      }
    }

    const rawFirst = mapping.firstName && row[mapping.firstName] ? row[mapping.firstName].trim() : '';
    const rawLast = mapping.lastName && row[mapping.lastName] ? row[mapping.lastName].trim() : '';
    const isFullNameSource = Boolean(
      mapping.firstName && !mapping.lastName && FULL_NAME_HEADERS.has(normalizeHeader(mapping.firstName))
    );

    let firstName: string | null = rawFirst || null;
    let lastName: string | null = rawLast || null;

    if (isFullNameSource && rawFirst) {
      if (!customData.name) customData.name = rawFirst;
      if (!customData.full_name) customData.full_name = rawFirst;
      const parts = rawFirst.split(/\s+/).filter(Boolean);
      if (parts.length > 1) {
        firstName = parts[0];
        lastName = parts.slice(1).join(' ');
      }
    }

    validContacts.push({
      email: rawEmail,
      firstName,
      lastName,
      company: mapping.company && row[mapping.company] ? row[mapping.company].trim() : null,
      customData,
    });
  });

  return {
    headers,
    suggestedMapping: mapping,
    totalRows: records.length,
    validContacts,
    duplicateCount,
    invalidRows,
  };
}
