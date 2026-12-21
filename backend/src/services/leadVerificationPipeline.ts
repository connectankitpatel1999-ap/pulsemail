import { Prisma, VerificationJobStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import { emitVerificationProgress } from './autopilotEvents';
import { parseAndValidateCsv, inferColumnMapping } from './csvImport';
import { validateEmailList } from './emailValidator';

export type LeadRoutingOutcome = 'verified_valid' | 'risky' | 'invalid';

export interface LeadVerificationItem {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  customData?: Record<string, string>;
}

export interface VerifiedLeadResult extends LeadVerificationItem {
  outcome: LeadRoutingOutcome;
  reason: string;
  provider: string;
}

export async function verifyWithExternalApi(
  email: string,
  options?: {
    millionVerifierKey?: string;
    zeroBounceKey?: string;
    fetchFn?: typeof fetch;
  }
): Promise<{ outcome: LeadRoutingOutcome; reason: string; provider: string } | null> {
  const mvKey = options?.millionVerifierKey ?? env.MILLIONVERIFIER_API_KEY;
  const zbKey = options?.zeroBounceKey ?? env.ZEROBOUNCE_API_KEY;
  const fetchImpl = options?.fetchFn ?? fetch;

  if (mvKey) {
    const url = `https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(
      mvKey
    )}&email=${encodeURIComponent(email)}&timeout=10`;
    const resp = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (resp.ok) {
      const data = (await resp.json()) as { result?: string; subresult?: string };
      const r = (data.result || '').toLowerCase();
      if (r === 'ok') {
        return { outcome: 'verified_valid', reason: 'MillionVerifier ok', provider: 'millionverifier' };
      }
      if (r === 'catch_all' || r === 'unknown') {
        return {
          outcome: 'risky',
          reason: `MillionVerifier ${data.subresult || r}`,
          provider: 'millionverifier',
        };
      }
      return {
        outcome: 'invalid',
        reason: `MillionVerifier ${data.subresult || r || 'invalid'}`,
        provider: 'millionverifier',
      };
    }
  }

  if (zbKey) {
    const url = `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(
      zbKey
    )}&email=${encodeURIComponent(email)}`;
    const resp = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (resp.ok) {
      const data = (await resp.json()) as { status?: string; sub_status?: string };
      const s = (data.status || '').toLowerCase();
      if (s === 'valid') {
        return { outcome: 'verified_valid', reason: 'ZeroBounce valid', provider: 'zerobounce' };
      }
      if (s === 'catch-all' || s === 'unknown' || s === 'do_not_mail') {
        return {
          outcome: 'risky',
          reason: `ZeroBounce ${data.sub_status || s}`,
          provider: 'zerobounce',
        };
      }
      return {
        outcome: 'invalid',
        reason: `ZeroBounce ${data.sub_status || s || 'invalid'}`,
        provider: 'zerobounce',
      };
    }
  }

  return null;
}

export async function createVerificationBatchJob(params: {
  name: string;
  leads: LeadVerificationItem[];
  eligibleListId?: string;
  quarantineListId?: string;
  createdById?: string;
  sync?: boolean;
}) {
  const externalProvider = env.MILLIONVERIFIER_API_KEY
    ? 'millionverifier'
    : env.ZEROBOUNCE_API_KEY
    ? 'zerobounce'
    : 'dns_only';

  const batch = await prisma.verificationBatch.create({
    data: {
      name: params.name.trim(),
      status: VerificationJobStatus.PENDING,
      eligibleListId: params.eligibleListId || null,
      quarantineListId: params.quarantineListId || null,
      totalCount: params.leads.length,
      externalProvider,
      createdById: params.createdById,
    },
  });

  emitVerificationProgress({
    batchId: batch.id,
    status: 'PENDING',
    totalCount: batch.totalCount,
    processedCount: 0,
    verifiedValidCount: 0,
    riskyCount: 0,
    invalidCount: 0,
  });

  if (params.sync) {
    return processVerificationBatch(batch.id, params.leads);
  }

  const { enqueueLeadVerificationJob } = await import('../queue/campaignQueue');
  await enqueueLeadVerificationJob(batch.id, params.leads);
  return batch;
}

export async function processVerificationBatch(
  batchId: string,
  leads: LeadVerificationItem[],
  options?: {
    checkDns?: boolean;
    fetchFn?: typeof fetch;
    millionVerifierKey?: string;
    zeroBounceKey?: string;
  }
) {
  const batch = await prisma.verificationBatch.findUnique({ where: { id: batchId } });
  if (!batch) {
    throw new Error(`VerificationBatch ${batchId} not found`);
  }

  await prisma.verificationBatch.update({
    where: { id: batch.id },
    data: { status: VerificationJobStatus.RUNNING, lastError: null },
  });

  emitVerificationProgress({
    batchId: batch.id,
    status: 'RUNNING',
    totalCount: leads.length,
    processedCount: 0,
    verifiedValidCount: 0,
    riskyCount: 0,
    invalidCount: 0,
  });

  try {
    const normalizedLeads = leads.map((l) => ({
      ...l,
      email: l.email.trim().toLowerCase(),
    }));
    const rawEmails = normalizedLeads.map((l) => l.email);
    const localValidation = await validateEmailList(rawEmails, {
      checkDns: options?.checkDns ?? true,
    });
    const localMap = new Map(localValidation.results.map((r) => [r.normalized, r]));

    const mvKey = options?.millionVerifierKey ?? env.MILLIONVERIFIER_API_KEY;
    const zbKey = options?.zeroBounceKey ?? env.ZEROBOUNCE_API_KEY;

    const evaluated: VerifiedLeadResult[] = [];
    let validRunning = 0;
    let riskyRunning = 0;
    let invalidRunning = 0;

    for (let idx = 0; idx < normalizedLeads.length; idx += 1) {
      const lead = normalizedLeads[idx];
      const local = localMap.get(lead.email);
      let itemResult: VerifiedLeadResult;
      if (!local || local.status === 'undeliverable') {
        itemResult = {
          ...lead,
          outcome: 'invalid',
          reason: local?.reason || 'Failed syntax/MX validation',
          provider: 'dns_only',
        };
        invalidRunning += 1;
      } else if (local.status === 'risky') {
        itemResult = {
          ...lead,
          outcome: 'risky',
          reason: local.reason,
          provider: 'dns_only',
        };
        riskyRunning += 1;
      } else if (mvKey || zbKey) {
        const ext = await verifyWithExternalApi(lead.email, {
          millionVerifierKey: mvKey,
          zeroBounceKey: zbKey,
          fetchFn: options?.fetchFn,
        }).catch(() => null);
        if (ext) {
          itemResult = {
            ...lead,
            outcome: ext.outcome,
            reason: ext.reason,
            provider: ext.provider,
          };
          if (ext.outcome === 'verified_valid') validRunning += 1;
          else if (ext.outcome === 'risky') riskyRunning += 1;
          else invalidRunning += 1;
        } else {
          itemResult = {
            ...lead,
            outcome: 'verified_valid',
            reason: local.reason,
            provider: 'dns_only',
          };
          validRunning += 1;
        }
      } else {
        itemResult = {
          ...lead,
          outcome: 'verified_valid',
          reason: local.reason,
          provider: 'dns_only',
        };
        validRunning += 1;
      }

      evaluated.push(itemResult);
      if ((idx + 1) % 10 === 0 || idx + 1 === normalizedLeads.length) {
        emitVerificationProgress({
          batchId: batch.id,
          status: 'RUNNING',
          totalCount: normalizedLeads.length,
          processedCount: idx + 1,
          verifiedValidCount: validRunning,
          riskyCount: riskyRunning,
          invalidCount: invalidRunning,
        });
      }
    }

    const validLeads = evaluated.filter((e) => e.outcome === 'verified_valid');
    const riskyLeads = evaluated.filter((e) => e.outcome === 'risky');
    const invalidLeads = evaluated.filter((e) => e.outcome === 'invalid');
    const quarantinedLeads = [...riskyLeads, ...invalidLeads];

    let eligibleListId = batch.eligibleListId;
    if (!eligibleListId && validLeads.length > 0) {
      const created = await prisma.recipientList.create({
        data: {
          name: `${batch.name} — Verified Leads`,
          description: 'Auto-routed verified_valid contacts from mailbox verification pipeline',
          createdById: batch.createdById,
        },
      });
      eligibleListId = created.id;
    }

    let quarantineListId = batch.quarantineListId;
    if (!quarantineListId && quarantinedLeads.length > 0) {
      const created = await prisma.recipientList.create({
        data: {
          name: `${batch.name} — Quarantine`,
          description: 'Quarantined risky and invalid addresses blocked from live outreach',
          createdById: batch.createdById,
        },
      });
      quarantineListId = created.id;
    }

    if (eligibleListId && validLeads.length > 0) {
      await prisma.contact.createMany({
        data: validLeads.map((l) => ({
          listId: eligibleListId!,
          email: l.email,
          firstName: l.firstName || null,
          lastName: l.lastName || null,
          company: l.company || null,
          customData: {
            ...(l.customData ?? {}),
            verificationStatus: 'verified_valid',
            verificationProvider: l.provider,
          },
        })),
        skipDuplicates: true,
      });
    }

    if (quarantineListId && quarantinedLeads.length > 0) {
      await prisma.contact.createMany({
        data: quarantinedLeads.map((l) => ({
          listId: quarantineListId!,
          email: l.email,
          firstName: l.firstName || null,
          lastName: l.lastName || null,
          company: l.company || null,
          customData: {
            ...(l.customData ?? {}),
            verificationStatus: l.outcome,
            verificationReason: l.reason,
          },
        })),
        skipDuplicates: true,
      });
    }

    const completed = await prisma.verificationBatch.update({
      where: { id: batch.id },
      data: {
        status: VerificationJobStatus.COMPLETED,
        eligibleListId,
        quarantineListId,
        totalCount: evaluated.length,
        verifiedValidCount: validLeads.length,
        riskyCount: riskyLeads.length,
        invalidCount: invalidLeads.length,
        results: evaluated.slice(0, 500) as unknown as Prisma.InputJsonValue,
      },
    });
    emitVerificationProgress({
      batchId: batch.id,
      status: 'COMPLETED',
      totalCount: evaluated.length,
      processedCount: evaluated.length,
      verifiedValidCount: validLeads.length,
      riskyCount: riskyLeads.length,
      invalidCount: invalidLeads.length,
    });
    return completed;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Verification pipeline error';
    const failed = await prisma.verificationBatch.update({
      where: { id: batch.id },
      data: {
        status: VerificationJobStatus.FAILED,
        lastError: message,
      },
    });
    emitVerificationProgress({
      batchId: batch.id,
      status: 'FAILED',
      totalCount: leads.length,
      processedCount: 0,
      verifiedValidCount: 0,
      riskyCount: 0,
      invalidCount: 0,
      lastError: message,
    });
    return failed;
  }
}

export function parseVerificationUploadBuffer(
  buffer: Buffer,
  filename: string,
  mapping?: {
    email?: string;
    firstName?: string;
    lastName?: string;
    company?: string;
  }
): {
  headers: string[];
  leads: LeadVerificationItem[];
} {
  const lower = filename.toLowerCase();
  let csvContent = '';

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new AppError(400, 'EMPTY_WORKBOOK', 'Uploaded Excel workbook contains no sheets');
    }
    csvContent = XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheetName]);
  } else {
    csvContent = buffer.toString('utf8');
  }

  if (!csvContent.trim()) {
    throw new AppError(400, 'EMPTY_FILE', 'Uploaded file contains no rows');
  }

  const parsed = parseAndValidateCsv(csvContent, mapping);
  const effectiveMapping = mapping?.email ? mapping : parsed.suggestedMapping;
  const leads: LeadVerificationItem[] = [
    ...parsed.validContacts.map((c) => ({
      email: c.email,
      firstName: c.firstName,
      lastName: c.lastName,
      company: c.company,
      customData: c.customData,
    })),
    ...parsed.invalidRows
      .filter((r) => Boolean(r.email))
      .map((r) => ({ email: r.email })),
  ];

  const headers =
    parsed.headers.length > 0
      ? parsed.headers
      : effectiveMapping.email
      ? [effectiveMapping.email]
      : inferColumnMapping([]).email
      ? []
      : [];

  return { headers, leads };
}

export async function populateBatchTargetList(
  batchId: string,
  type: 'eligible' | 'quarantine',
  options?: { listName?: string; userId?: string }
) {
  const batch = await prisma.verificationBatch.findUnique({ where: { id: batchId } });
  if (!batch) {
    throw new AppError(404, 'BATCH_NOT_FOUND', 'Verification batch not found');
  }

  const rawResults = Array.isArray(batch.results)
    ? (batch.results as unknown as VerifiedLeadResult[])
    : [];

  const filtered =
    type === 'eligible'
      ? rawResults.filter((r) => r.outcome === 'verified_valid')
      : rawResults.filter((r) => r.outcome === 'risky' || r.outcome === 'invalid');

  if (filtered.length === 0) {
    throw new AppError(
      400,
      'NO_MATCHING_LEADS',
      `Batch has no ${type === 'eligible' ? 'verified valid' : 'risky/invalid'} leads to add`
    );
  }

  const existingListId = type === 'eligible' ? batch.eligibleListId : batch.quarantineListId;
  let targetList = existingListId
    ? await prisma.recipientList.findUnique({ where: { id: existingListId } })
    : null;

  if (!targetList || options?.listName?.trim()) {
    const defaultName =
      type === 'eligible' ? `${batch.name} — Eligible Leads` : `${batch.name} — Quarantine`;
    targetList = await prisma.recipientList.create({
      data: {
        name: options?.listName?.trim() || defaultName,
        description:
          type === 'eligible'
            ? 'Verified deliverable leads created from Autopilot verification batch'
            : 'Quarantined risky and invalid leads isolated from live campaigns',
        createdById: options?.userId ?? batch.createdById,
      },
    });
  }

  const created = await prisma.contact.createMany({
    data: filtered.map((l) => ({
      listId: targetList!.id,
      email: l.email.toLowerCase(),
      firstName: l.firstName || null,
      lastName: l.lastName || null,
      company: l.company || null,
      customData: {
        ...(l.customData ?? {}),
        verificationStatus: l.outcome,
        verificationReason: l.reason,
        verificationProvider: l.provider,
      },
    })),
    skipDuplicates: true,
  });

  const updatedBatch = await prisma.verificationBatch.update({
    where: { id: batch.id },
    data:
      type === 'eligible'
        ? { eligibleListId: targetList.id }
        : { quarantineListId: targetList.id },
  });

  return {
    list: targetList,
    addedCount: created.count,
    totalMatching: filtered.length,
    batch: updatedBatch,
  };
}
