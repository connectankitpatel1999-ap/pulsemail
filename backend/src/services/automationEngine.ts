import { AutomationStatus, CampaignStatus, Prisma, SendStatus } from '@prisma/client';
import emailAddresses from 'email-addresses';
import { env } from '../config/env';
import { prisma } from '../db/prisma';
import { AppError } from '../middleware/errorHandler';
import { dispatchCampaign } from './campaignDispatcher';
import { enqueueAutomationPrepJob } from '../queue/campaignQueue';
import { getDeliveryPolicy } from './deliveryPolicy';
import { getEffectiveAppEnv } from './systemSettings';
import { getRuntimeEmailProvider } from '../providers/factory';
import { AttachmentMetadata, loadEmailAttachments, mergeAttachmentLists } from './attachmentLoader';
import { isValidEmail, parseAndValidateCsv, ParsedContactRow } from './csvImport';
import { isReservedTestDomain, validateEmailList } from './emailValidator';
import {
  EmailFormat,
  generateTemplateDraftSmart,
  TemplateTone,
  VisualTheme,
  WritingStyle,
} from './templateGenerator';
import {
  buildContactTemplateVariables,
  extractTemplateVariables,
  htmlToPlainText,
  renderTemplate,
} from './templateRenderer';
import { sanitizeEmailHtml } from './htmlSanitizer';
import { buildUnsubscribeMetadata } from './unsubscribe';

export type StepStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'failed'
  | 'waiting_approval'
  | 'skipped'
  | 'cancelled';

export interface AutomationStepState {
  id:
    | 'validate_recipients'
    | 'prepare_list'
    | 'prepare_template'
    | 'prepare_campaign_preview'
    | 'approval_gate'
    | 'dispatch_and_monitor';
  label: string;
  status: StepStatus;
  detail?: string;
  error?: string;
  attempts: number;
  updatedAt: string;
}

export interface AutomationInputPayload {
  runName: string;
  csvContent?: string;
  manualEmails?: string;
  existingListId?: string;
  templateSource: 'existing' | 'auto' | 'upload';
  existingTemplateId?: string;
  autoPrompt?: string;
  autoFormat?: EmailFormat;
  autoTone?: TemplateTone;
  autoWritingStyle?: WritingStyle;
  visualTheme?: VisualTheme;
  brandName?: string;
  brandContext?: string;
  ctaUrl?: string;
  accentColor?: string;
  includePersonalization?: boolean;
  uploadedName?: string;
  uploadedSubject?: string;
  uploadedHtml?: string;
  subjectOverride?: string;
  attachments?: AttachmentMetadata[];
  skipRiskyEmails?: boolean;
  scheduledAt?: string;
  variableValues?: Record<string, string>;
}

export interface RecipientValidationOutput {
  totalRaw: number;
  validContacts: ParsedContactRow[];
  duplicateCount: number;
  invalidEntries: Array<{ source: string; value: string; reason: string }>;
  riskyCount?: number;
  disposableCount?: number;
  typoCount?: number;
  alreadySuppressedCount: number;
}

function buildInitialSteps(): AutomationStepState[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'validate_recipients',
      label: 'Validate & deduplicate recipients',
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    },
    {
      id: 'prepare_list',
      label: 'Save audience list',
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    },
    {
      id: 'prepare_template',
      label: 'Prepare email template',
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    },
    {
      id: 'prepare_campaign_preview',
      label: 'Filter suppressions & render preview',
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    },
    {
      id: 'approval_gate',
      label: 'Request your approval before sending',
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    },
    {
      id: 'dispatch_and_monitor',
      label: 'Send emails & monitor delivery',
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    },
  ];
}

export function parseManualEmailAddress(raw: string): {
  name: string | null;
  email: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { name: null, email: '' };
  }
  const parsed = emailAddresses.parseOneAddress({
    input: trimmed,
    rfc6532: true,
    rejectTLD: true,
  });
  if (parsed && parsed.type === 'mailbox' && parsed.address) {
    const cleanName = parsed.name ? parsed.name.trim().replace(/\s+/g, ' ') : '';
    return {
      name: cleanName && !cleanName.includes('@') ? cleanName : null,
      email: parsed.address.trim().toLowerCase(),
    };
  }
  const angleFallback = trimmed.match(/<([^>]+)>/);
  return {
    name: null,
    email: (angleFallback ? angleFallback[1] : trimmed).trim().toLowerCase(),
  };
}

export function extractEmailToken(raw: string): string {
  return parseManualEmailAddress(raw).email;
}

export function splitManualRecipientInput(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;
  let angleDepth = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const prev = i > 0 ? raw[i - 1] : '';

    if (ch === '"' && prev !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (!inQuotes) {
      if (ch === '<') angleDepth += 1;
      else if (ch === '>' && angleDepth > 0) angleDepth -= 1;

      if (angleDepth === 0 && (ch === '\n' || ch === '\r' || ch === ',' || ch === ';')) {
        const trimmed = current.trim();
        if (trimmed) tokens.push(trimmed);
        current = '';
        continue;
      }
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) tokens.push(tail);
  return tokens;
}

function parseManualRecipientToken(raw: string): {
  email: string;
  firstName: string | null;
  lastName: string | null;
  customData: Record<string, string>;
} {
  const { name, email } = parseManualEmailAddress(raw);

  if (!name) {
    return {
      email,
      firstName: null,
      lastName: null,
      customData: {},
    };
  }

  let firstName: string | null = null;
  let lastName: string | null = null;

  if (name.includes(',')) {
    const [lastPart, firstPart] = name.split(',').map((p) => p.trim());
    firstName = firstPart || null;
    lastName = lastPart || null;
  } else {
    const parts = name.split(/\s+/).filter(Boolean);
    firstName = parts[0] || null;
    lastName = parts.length > 1 ? parts.slice(1).join(' ') : null;
  }

  return {
    email,
    firstName,
    lastName,
    customData: {
      name,
      full_name: name,
    },
  };
}

export function parseAutomationRecipients(
  csvContent?: string,
  manualEmails?: string
): Omit<RecipientValidationOutput, 'alreadySuppressedCount'> {
  const seen = new Set<string>();
  const validContacts: ParsedContactRow[] = [];
  const invalidEntries: Array<{ source: string; value: string; reason: string }> = [];
  let duplicateCount = 0;
  let totalRaw = 0;

  if (csvContent && csvContent.trim().length > 0) {
    const csvResult = parseAndValidateCsv(csvContent);
    totalRaw += csvResult.totalRows;
    duplicateCount += csvResult.duplicateCount;

    for (const inv of csvResult.invalidRows) {
      invalidEntries.push({
        source: `CSV row ${inv.rowNumber}`,
        value: inv.email || '(blank)',
        reason: inv.reason,
      });
    }

    for (const contact of csvResult.validContacts) {
      if (seen.has(contact.email)) {
        duplicateCount += 1;
      } else {
        seen.add(contact.email);
        validContacts.push(contact);
      }
    }
  }

  if (manualEmails && manualEmails.trim().length > 0) {
    const tokens = splitManualRecipientInput(manualEmails);

    for (const token of tokens) {
      totalRaw += 1;
      const parsedToken = parseManualRecipientToken(token);
      const email = parsedToken.email;
      if (!isValidEmail(email)) {
        invalidEntries.push({
          source: 'Manual input',
          value: token,
          reason: 'Invalid email syntax',
        });
        continue;
      }
      if (seen.has(email)) {
        duplicateCount += 1;
        continue;
      }
      seen.add(email);
      validContacts.push({
        email,
        firstName: parsedToken.firstName,
        lastName: parsedToken.lastName,
        company: null,
        customData: parsedToken.customData,
      });
    }
  }

  return {
    totalRaw,
    validContacts,
    duplicateCount,
    invalidEntries,
  };
}

function updateStep(
  steps: AutomationStepState[],
  stepId: AutomationStepState['id'],
  patch: Partial<AutomationStepState>
): AutomationStepState[] {
  const now = new Date().toISOString();
  return steps.map((step) =>
    step.id === stepId
      ? {
          ...step,
          ...patch,
          updatedAt: now,
        }
      : step
  );
}

async function withTransientRetry<T>(
  fn: () => Promise<T>,
  onAttempt?: (attempt: number) => void
): Promise<{ result: T; attempts: number }> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt < 3) {
    attempt += 1;
    onAttempt?.(attempt);
    try {
      const result = await fn();
      return { result, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (err instanceof AppError && err.statusCode < 500) {
        throw err;
      }
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 400));
      }
    }
  }
  throw lastError;
}

export async function createAutomationRun(
  input: AutomationInputPayload,
  userId?: string,
  options?: { sync?: boolean }
) {
  const hasExistingList = Boolean(input.existingListId?.trim());
  const hasUploadedRecipients = Boolean(input.csvContent?.trim() || input.manualEmails?.trim());
  if (hasExistingList && hasUploadedRecipients) {
    throw new AppError(
      400,
      'AMBIGUOUS_RECIPIENT_SOURCE',
      'Choose either an existing audience list or provide CSV/manual email addresses, not both.'
    );
  }

  const run = await prisma.automationRun.create({
    data: {
      name: input.runName,
      status: AutomationStatus.RUNNING,
      currentStep: 'validate_recipients',
      completedSteps: [],
      inputPayload: input as unknown as Prisma.InputJsonValue,
      stepsState: buildInitialSteps() as unknown as Prisma.InputJsonValue,
      listId: input.existingListId || null,
      templateId: input.templateSource === 'existing' ? input.existingTemplateId || null : null,
      createdById: userId,
    },
  });

  if (options?.sync) {
    return executeAutomationPreparation(run.id, run);
  }

  await enqueueAutomationPrepJob(run.id);
  return run;
}

export async function executeAutomationPreparation(
  runId: string,
  initialRun?: Awaited<ReturnType<typeof prisma.automationRun.findUnique>>
) {
  let run =
    initialRun ?? (await prisma.automationRun.findUnique({ where: { id: runId } }));
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }

  if (run.status === AutomationStatus.CANCELLED || run.status === AutomationStatus.COMPLETED) {
    return run;
  }

  const input = run.inputPayload as unknown as AutomationInputPayload;
  let steps = (Array.isArray(run.stepsState)
    ? run.stepsState
    : buildInitialSteps()) as unknown as AutomationStepState[];
  const completed = new Set(run.completedSteps);

  let resolvedListId: string | null = run.listId;
  let resolvedTemplateId: string | null = run.templateId;
  let resolvedCampaignId: string | null = run.campaignId;
  let currentStepId: AutomationStepState['id'] = 'validate_recipients';
  let validationSummaryPayload: Record<string, unknown> | null = null;

  const persist = async (patch: Prisma.AutomationRunUpdateInput) => {
    run = await prisma.automationRun.update({
      where: { id: runId },
      data: {
        ...patch,
        listId: resolvedListId,
        templateId: resolvedTemplateId,
        campaignId: resolvedCampaignId,
        completedSteps: Array.from(completed),
        stepsState: steps as unknown as Prisma.InputJsonValue,
      },
    });
    return run;
  };

  let validationResult: (RecipientValidationOutput & {
    existingListCount: number;
    suppressedEmailsSet: Set<string>;
    existingContacts?: Array<{
      id: string;
      email: string;
      firstName: string | null;
      lastName: string | null;
      company: string | null;
      customData?: Prisma.JsonValue;
    }>;
  }) | null = null;

  try {
    const step1Task = async () => {
      if (completed.has('validate_recipients')) return null;
      currentStepId = 'validate_recipients';
      steps = updateStep(steps, 'validate_recipients', { status: 'running', error: undefined });

      const { result, attempts } = await withTransientRetry(async () => {
        if (input.existingListId && !input.csvContent?.trim() && !input.manualEmails?.trim()) {
          const listContacts = await prisma.contact.findMany({
            where: { listId: input.existingListId },
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              company: true,
              customData: true,
            },
            orderBy: { createdAt: 'asc' },
          });
          if (listContacts.length === 0) {
            throw new AppError(
              400,
              'EMPTY_LIST',
              'Selected recipient list has zero contacts. Upload a CSV or enter email addresses.'
            );
          }
          const suppressions = await prisma.suppression.findMany({
            where: { email: { in: listContacts.map((c) => c.email.toLowerCase()) } },
            select: { email: true },
          });
          const suppressedEmailsSet = new Set(suppressions.map((s) => s.email.toLowerCase()));
          return {
            totalRaw: listContacts.length,
            validContacts: [] as ParsedContactRow[],
            duplicateCount: 0,
            invalidEntries: [] as Array<{ source: string; value: string; reason: string }>,
            alreadySuppressedCount: suppressedEmailsSet.size,
            existingListCount: listContacts.length,
            suppressedEmailsSet,
            existingContacts: listContacts,
          };
        }

        const parsed = parseAutomationRecipients(input.csvContent, input.manualEmails);
        if (parsed.validContacts.length === 0) {
          throw new AppError(
            400,
            'NO_VALID_RECIPIENTS',
            'No valid email addresses were found. Please upload a CSV or enter at least one valid email address.'
          );
        }

        const candidateEmails = parsed.validContacts.map((c) => c.email.toLowerCase());
        const [validation, suppressions] = await Promise.all([
          validateEmailList(candidateEmails, { checkDns: true }),
          prisma.suppression.findMany({
            where: { email: { in: candidateEmails } },
            select: { email: true },
          }),
        ]);

        const suppressedEmailsSet = new Set(suppressions.map((s) => s.email.toLowerCase()));
        const byEmail = new Map(validation.results.map((r) => [r.normalized, r]));

        const activePolicy = await getDeliveryPolicy();
        const filteredContacts: ParsedContactRow[] = [];
        const extraInvalid: Array<{ source: string; value: string; reason: string }> = [];

        for (const contact of parsed.validContacts) {
          const check = byEmail.get(contact.email.toLowerCase());
          if (!check) {
            filteredContacts.push(contact);
            continue;
          }
          const isReservedTest = isReservedTestDomain(check.domain);
          if (check.status === 'undeliverable' && !(activePolicy.emailMode === 'sandbox' && isReservedTest)) {
            extraInvalid.push({
              source: 'Domain / MX validation',
              value: contact.email,
              reason: check.reason,
            });
            continue;
          }
          if (input.skipRiskyEmails && check.status === 'risky') {
            extraInvalid.push({
              source: 'Risky email filter',
              value: contact.email,
              reason: check.reason,
            });
            continue;
          }
          filteredContacts.push(contact);
        }

        if (filteredContacts.length === 0) {
          throw new AppError(
            400,
            'NO_VALID_RECIPIENTS',
            'All provided email addresses failed validation (invalid domain, missing MX, or risky filter).'
          );
        }

        let alreadySuppressedCount = 0;
        for (const c of filteredContacts) {
          if (suppressedEmailsSet.has(c.email.toLowerCase())) alreadySuppressedCount += 1;
        }

        return {
          totalRaw: parsed.totalRaw,
          validContacts: filteredContacts,
          duplicateCount: parsed.duplicateCount,
          invalidEntries: [...parsed.invalidEntries, ...extraInvalid],
          riskyCount: validation.summary.risky,
          disposableCount: validation.summary.disposableCount,
          typoCount: validation.summary.typoCount,
          alreadySuppressedCount,
          existingListCount: 0,
          suppressedEmailsSet,
        };
      });

      const validTotal = result.existingListCount || result.validContacts.length;
      completed.add('validate_recipients');
      steps = updateStep(steps, 'validate_recipients', {
        status: 'done',
        attempts,
        detail: `${validTotal} valid unique recipients (${result.duplicateCount} duplicates removed, ${result.invalidEntries.length} invalid skipped, ${result.riskyCount ?? 0} risky flagged, ${result.alreadySuppressedCount} suppressed).`,
      });
      validationSummaryPayload = {
        validation: {
          totalRaw: result.totalRaw,
          validCount: validTotal,
          duplicateCount: result.duplicateCount,
          invalidCount: result.invalidEntries.length,
          invalidSamples: result.invalidEntries.slice(0, 15),
          riskyCount: result.riskyCount ?? 0,
          disposableCount: result.disposableCount ?? 0,
          typoCount: result.typoCount ?? 0,
          alreadySuppressedCount: result.alreadySuppressedCount,
        },
      };
      return result;
    };

    const step3Task = async () => {
      if (completed.has('prepare_template') && resolvedTemplateId) {
        return prisma.template.findUnique({ where: { id: resolvedTemplateId } });
      }
      steps = updateStep(steps, 'prepare_template', { status: 'running', error: undefined });

      const { result: templateObj, attempts } = await withTransientRetry(async () => {
        if (resolvedTemplateId && input.templateSource !== 'existing') {
          const existing = await prisma.template.findUnique({ where: { id: resolvedTemplateId } });
          if (existing) return existing;
        }

        if (input.templateSource === 'existing') {
          if (!input.existingTemplateId) {
            throw new AppError(400, 'TEMPLATE_REQUIRED', 'Please select a template to use.');
          }
          const existing = await prisma.template.findUnique({ where: { id: input.existingTemplateId } });
          if (!existing) {
            throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Selected template was not found.');
          }
          return existing;
        }

        if (input.templateSource === 'upload') {
          const rawHtml = (input.uploadedHtml || '').trim();
          const subj = (input.uploadedSubject || '').trim();
          if (!rawHtml || !subj) {
            throw new AppError(
              400,
              'UPLOADED_TEMPLATE_INCOMPLETE',
              'Uploaded template needs both a subject line and HTML content.'
            );
          }
          const html = sanitizeEmailHtml(rawHtml);
          const textBody = htmlToPlainText(html);
          const variables = extractTemplateVariables(subj, html, textBody);
          return prisma.template.create({
            data: {
              name: (input.uploadedName || `${input.runName} — Template`).trim(),
              subject: subj,
              attachments: (input.attachments || []) as unknown as Prisma.InputJsonValue,
              htmlBody: html,
              textBody,
              variables,
              createdById: run!.createdById,
            },
          });
        }

        if (!input.autoPrompt || !input.autoPrompt.trim()) {
          throw new AppError(
            400,
            'TEMPLATE_PROMPT_REQUIRED',
            'Please write a short description of the email you want the bot to generate.'
          );
        }

        let recipientContext = '';
        if (input.csvContent?.trim()) {
          const parsedMeta = parseAndValidateCsv(input.csvContent);
          const sample = parsedMeta.validContacts[0];
          const customKeys = sample?.customData ? Object.keys(sample.customData) : [];
          recipientContext = `CSV upload (${parsedMeta.validContacts.length} recipients). Available tokens: first_name, last_name, company${
            customKeys.length > 0 ? `, ${customKeys.join(', ')}` : ''
          }.${sample?.company ? ` Example company: ${sample.company}.` : ''}`;
        } else if (input.existingListId) {
          const list = await prisma.recipientList.findUnique({
            where: { id: input.existingListId },
            select: {
              name: true,
              _count: { select: { contacts: true } },
              contacts: {
                take: 3,
                select: { firstName: true, company: true, customData: true },
              },
            },
          });
          if (list) {
            const companies = list.contacts
              .map((c) => c.company)
              .filter((v): v is string => Boolean(v));
            const customKeys =
              list.contacts[0]?.customData &&
              typeof list.contacts[0].customData === 'object' &&
              !Array.isArray(list.contacts[0].customData)
                ? Object.keys(list.contacts[0].customData as Record<string, unknown>)
                : [];
            recipientContext = `Audience list "${list.name}" (${list._count.contacts} contacts).${
              customKeys.length > 0 ? ` Custom tokens: ${customKeys.join(', ')}.` : ''
            }${companies.length > 0 ? ` Sample companies: ${companies.join(', ')}.` : ''}`;
          }
        }

        const effectiveEnv = await getEffectiveAppEnv();
        const draft = await generateTemplateDraftSmart(
          {
            mode: 'prompt',
            prompt: input.autoPrompt,
            format: input.autoFormat || 'auto',
            tone: input.autoTone,
            writingStyle: input.autoWritingStyle,
            visualTheme: input.visualTheme,
            geminiModel: effectiveEnv.GEMINI_MODEL,
            brandName: input.brandName || effectiveEnv.EMAIL_FROM_NAME,
            brandContext: input.brandContext,
            recipientContext: recipientContext || undefined,
            ctaUrl: input.ctaUrl,
            accentColor: input.accentColor,
            includePersonalization: input.includePersonalization === true,
            templateName: `${input.runName} — Template`,
          },
          effectiveEnv.GEMINI_API_KEY
        );

        return prisma.template.create({
          data: {
            name: draft.name,
            subject: draft.subject,
            preheader: draft.preheader || null,
            attachments: (input.attachments || []) as unknown as Prisma.InputJsonValue,
            htmlBody: sanitizeEmailHtml(draft.htmlBody),
            textBody: draft.textBody,
            variables: draft.variables,
            createdById: run!.createdById,
          },
        });
      });

      resolvedTemplateId = templateObj.id;
      completed.add('prepare_template');
      steps = updateStep(steps, 'prepare_template', {
        status: 'done',
        attempts,
        detail: `Template "${templateObj.name}" is ready.`,
      });
      return templateObj;
    };

    const [step1Res, preparedTemplate] = await Promise.all([step1Task(), step3Task()]);
    validationResult = step1Res;

    const inMemoryContacts = validationResult?.existingContacts ?? null;

    if (!completed.has('prepare_list')) {
      currentStepId = 'prepare_list';
      steps = updateStep(steps, 'prepare_list', { status: 'running', error: undefined });

      const { result: listInfo, attempts } = await withTransientRetry(async () => {
        if (resolvedListId) {
          const exists = await prisma.recipientList.findUnique({ where: { id: resolvedListId } });
          if (exists) {
            if (validationResult && validationResult.validContacts.length > 0) {
              await prisma.contact.createMany({
                data: validationResult.validContacts.map((c) => ({
                  listId: exists.id,
                  email: c.email,
                  firstName: c.firstName,
                  lastName: c.lastName,
                  company: c.company,
                  customData: c.customData,
                })),
                skipDuplicates: true,
              });
            }
            const count =
              validationResult?.existingListCount ||
              validationResult?.validContacts.length ||
              (await prisma.contact.count({ where: { listId: exists.id } }));
            return { id: exists.id, count };
          }
        }

        const contactsToInsert =
          validationResult?.validContacts ??
          parseAutomationRecipients(input.csvContent, input.manualEmails).validContacts;

        const createdList = await prisma.recipientList.create({
          data: {
            name: `${input.runName} — Audience`,
            description: 'Created automatically by PulseMail Automation Bot',
            createdById: run!.createdById,
          },
        });

        if (contactsToInsert.length > 0) {
          await prisma.contact.createMany({
            data: contactsToInsert.map((c) => ({
              listId: createdList.id,
              email: c.email,
              firstName: c.firstName,
              lastName: c.lastName,
              company: c.company,
              customData: c.customData,
            })),
            skipDuplicates: true,
          });
        }

        return { id: createdList.id, count: contactsToInsert.length };
      });

      resolvedListId = listInfo.id;
      completed.add('prepare_list');
      steps = updateStep(steps, 'prepare_list', {
        status: 'done',
        attempts,
        detail: `Audience list ready with ${listInfo.count} contacts.`,
      });
    }

    if (!completed.has('prepare_campaign_preview')) {
      currentStepId = 'prepare_campaign_preview';
      steps = updateStep(steps, 'prepare_campaign_preview', { status: 'running', error: undefined });

      const { result: prep, attempts } = await withTransientRetry(async () => {
        const currentListId = resolvedListId!;
        const currentTemplateId = resolvedTemplateId!;

        const template =
          preparedTemplate ??
          (await prisma.template.findUniqueOrThrow({ where: { id: currentTemplateId } }));

        const contactsList =
          inMemoryContacts ??
          (validationResult && validationResult.validContacts.length > 0
            ? validationResult.validContacts.map((c, idx) => ({
                id: `tmp-${idx}`,
                email: c.email,
                firstName: c.firstName,
                lastName: c.lastName,
                company: c.company,
                customData: c.customData,
              }))
            : await prisma.contact.findMany({
                where: { listId: currentListId },
                select: {
                  id: true,
                  email: true,
                  firstName: true,
                  lastName: true,
                  company: true,
                  customData: true,
                },
                orderBy: { createdAt: 'asc' },
              }));

        let suppressedSet: Set<string>;
        if (validationResult?.suppressedEmailsSet) {
          suppressedSet = validationResult.suppressedEmailsSet;
        } else {
          const suppressions = await prisma.suppression.findMany({
            where: { email: { in: contactsList.map((c) => c.email.toLowerCase()) } },
            select: { email: true },
          });
          suppressedSet = new Set(suppressions.map((s) => s.email.toLowerCase()));
        }

        const eligibleContacts = contactsList.filter(
          (c) => !suppressedSet.has(c.email.toLowerCase())
        );

        const mergedAttachments = mergeAttachmentLists(
          template.attachments,
          input.attachments
        );

        let campaign = resolvedCampaignId
          ? await prisma.campaign.findUnique({ where: { id: resolvedCampaignId } })
          : null;

        if (!campaign) {
          campaign = await prisma.campaign.create({
            data: {
              name: input.runName,
              subjectOverride: input.subjectOverride?.trim() || null,
              attachments: mergedAttachments as unknown as Prisma.InputJsonValue,
              templateId: template.id,
              listId: currentListId,
              totalRecipients: contactsList.length,
              suppressedCount: suppressedSet.size,
              createdById: run!.createdById,
            },
          });
        }

        const sampleContact = eligibleContacts[0] || contactsList[0];
        const sampleEmail = sampleContact?.email || 'alex@example.com';
        const { unsubscribeUrl } = buildUnsubscribeMetadata(sampleEmail, campaign.id);
        const activeSubject = campaign.subjectOverride || template.subject;
        const sampleVariables = buildContactTemplateVariables(
          sampleContact ?? { email: sampleEmail },
          {
            variableDefaults: input.variableValues,
            unsubscribeUrl,
          }
        );
        const rendered = renderTemplate(
          {
            subject: activeSubject,
            htmlBody: template.htmlBody,
            textBody: template.textBody,
            preheader: template.preheader,
          },
          sampleVariables
        );

        const [policy, effectiveEnv] = await Promise.all([
          getDeliveryPolicy(),
          getEffectiveAppEnv(),
        ]);

        return {
          campaignId: campaign.id,
          previewData: {
            campaignName: campaign.name,
            templateName: template.name,
            sampleRecipient: sampleEmail,
            rawSubject: activeSubject,
            rawHtmlBody: template.htmlBody,
            rawTextBody: template.textBody,
            attachments: mergedAttachments,
            renderedSubject: rendered.subject,
            renderedHtml: rendered.html,
            renderedText: rendered.text,
            totalContacts: contactsList.length,
            suppressedCount: suppressedSet.size,
            eligibleCount: eligibleContacts.length,
            emailMode: policy.emailMode,
            provider: effectiveEnv.EMAIL_PROVIDER,
            sandboxTarget: effectiveEnv.SANDBOX_REDIRECT_EMAIL || null,
            estimatedCost:
              policy.emailMode === 'sandbox'
                ? 0
                : Number((eligibleContacts.length * effectiveEnv.EMAIL_COST_PER_EMAIL).toFixed(4)),
            currency: effectiveEnv.EMAIL_COST_CURRENCY,
          },
        };
      });

      resolvedCampaignId = prep.campaignId;
      completed.add('prepare_campaign_preview');
      steps = updateStep(steps, 'prepare_campaign_preview', {
        status: 'done',
        attempts,
        detail: `${prep.previewData.eligibleCount} recipients eligible to send (${prep.previewData.suppressedCount} suppressed skipped).`,
      });
      steps = updateStep(steps, 'approval_gate', {
        status: 'waiting_approval',
        detail:
          prep.previewData.eligibleCount === 0
            ? 'All recipients are suppressed — please review before finishing.'
            : `Ready to send ${prep.previewData.eligibleCount} email(s) in ${prep.previewData.emailMode.toUpperCase()} mode. Waiting for your approval.`,
      });

      await persist({
        ...(validationSummaryPayload
          ? { summaryData: validationSummaryPayload as unknown as Prisma.InputJsonValue }
          : {}),
        previewData: prep.previewData as unknown as Prisma.InputJsonValue,
        status: AutomationStatus.AWAITING_APPROVAL,
        currentStep: 'approval_gate',
        lastError: null,
      });
    }

    return run;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Automation step failed';
    steps = updateStep(steps, currentStepId, {
      status: 'failed',
      error: message,
      attempts: (steps.find((s) => s.id === currentStepId)?.attempts ?? 0) + 1,
    });
    return persist({
      ...(validationSummaryPayload
        ? { summaryData: validationSummaryPayload as unknown as Prisma.InputJsonValue }
        : {}),
      currentStep: currentStepId,
      status: AutomationStatus.FAILED,
      lastError: message,
    });
  }
}

export function canApproveRunStatus(status: AutomationStatus): boolean {
  return (
    status === AutomationStatus.AWAITING_APPROVAL ||
    status === AutomationStatus.PENDING_APPROVAL
  );
}

export async function requestAutomationApproval(
  runId: string,
  userId?: string,
  note?: string
) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }

  if (run.status === AutomationStatus.PENDING_APPROVAL) {
    return run;
  }

  if (run.status !== AutomationStatus.AWAITING_APPROVAL) {
    throw new AppError(
      409,
      'INVALID_AUTOMATION_STATE',
      `Approval can only be requested when the run is awaiting approval (current: ${run.status}).`
    );
  }

  let steps = (run.stepsState as unknown as AutomationStepState[]) || buildInitialSteps();
  const trimmedNote = note?.trim() || null;
  steps = updateStep(steps, 'approval_gate', {
    status: 'waiting_approval',
    detail: trimmedNote
      ? `Submitted for Admin approval (${trimmedNote}).`
      : 'Submitted for Admin approval. Waiting for an Admin to review & dispatch.',
  });

  return prisma.automationRun.update({
    where: { id: run.id },
    data: {
      status: AutomationStatus.PENDING_APPROVAL,
      currentStep: 'approval_gate',
      approvalRequestedAt: new Date(),
      approvalRequestedById: userId ?? null,
      approvalNote: trimmedNote,
      rejectedAt: null,
      rejectedById: null,
      rejectionReason: null,
      stepsState: steps as unknown as Prisma.InputJsonValue,
    },
  });
}

export async function rejectAutomationRun(
  runId: string,
  adminId?: string,
  reason?: string
) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }

  if (!canApproveRunStatus(run.status)) {
    throw new AppError(
      409,
      'INVALID_AUTOMATION_STATE',
      `Run cannot be rejected from status ${run.status}`
    );
  }

  const trimmedReason =
    reason?.trim() || 'Returned by Admin for template or audience revisions.';
  let steps = (run.stepsState as unknown as AutomationStepState[]) || buildInitialSteps();
  steps = updateStep(steps, 'approval_gate', {
    status: 'waiting_approval',
    detail: `Returned by Admin: ${trimmedReason}`,
  });

  return prisma.automationRun.update({
    where: { id: run.id },
    data: {
      status: AutomationStatus.AWAITING_APPROVAL,
      currentStep: 'approval_gate',
      rejectedAt: new Date(),
      rejectedById: adminId ?? null,
      rejectionReason: trimmedReason,
      stepsState: steps as unknown as Prisma.InputJsonValue,
    },
  });
}

export async function approveAndDispatchRun(runId: string) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }

  if (!canApproveRunStatus(run.status)) {
    throw new AppError(
      409,
      'INVALID_AUTOMATION_STATE',
      `Run cannot be approved from status ${run.status}`
    );
  }

  if (!run.campaignId) {
    throw new AppError(400, 'MISSING_CAMPAIGN', 'Campaign was not prepared for this run');
  }

  const input = run.inputPayload as unknown as AutomationInputPayload;
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : undefined;

  let steps = (run.stepsState as unknown as AutomationStepState[]) || buildInitialSteps();
  const completed = new Set(run.completedSteps);
  completed.add('approval_gate');

  steps = updateStep(steps, 'approval_gate', {
    status: 'done',
    detail: 'Approved by user.',
  });
  steps = updateStep(steps, 'dispatch_and_monitor', {
    status: 'running',
    attempts: 1,
    detail: 'Queueing emails for delivery...',
    error: undefined,
  });

  await prisma.automationRun.update({
    where: { id: run.id },
    data: {
      status: AutomationStatus.DISPATCHING,
      currentStep: 'dispatch_and_monitor',
      approvedAt: new Date(),
      rejectedAt: null,
      rejectedById: null,
      rejectionReason: null,
      completedSteps: Array.from(completed),
      stepsState: steps as unknown as Prisma.InputJsonValue,
    },
  });

  try {
    const dispatch = await dispatchCampaign(run.campaignId, scheduledAt);
    steps = updateStep(steps, 'dispatch_and_monitor', {
      status: dispatch.queuedCount === 0 && !dispatch.enqueuedAsync ? 'done' : 'running',
      detail:
        dispatch.queuedCount === 0 && !dispatch.enqueuedAsync
          ? `Finished immediately (${dispatch.suppressedCount} suppressed, 0 queued).`
          : `Queued ${dispatch.queuedCount} email(s) for background delivery.`,
    });

    await prisma.automationRun.update({
      where: { id: run.id },
      data: {
        stepsState: steps as unknown as Prisma.InputJsonValue,
      },
    });

    return syncAutomationProgress(run.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to queue campaign';
    steps = updateStep(steps, 'dispatch_and_monitor', {
      status: 'failed',
      error: message,
    });
    return prisma.automationRun.update({
      where: { id: run.id },
      data: {
        status: AutomationStatus.FAILED,
        lastError: message,
        stepsState: steps as unknown as Prisma.InputJsonValue,
      },
    });
  }
}

export function isAutomationDispatchComplete(
  queuedCount: number,
  campaignStatus?: CampaignStatus | null
): boolean {
  if (queuedCount > 0) return false;
  if (!campaignStatus) return true;
  return (
    campaignStatus === CampaignStatus.COMPLETED ||
    campaignStatus === CampaignStatus.FAILED ||
    campaignStatus === CampaignStatus.CANCELLED
  );
}

export async function syncAutomationProgress(runId: string) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }

  if (run.status !== AutomationStatus.DISPATCHING || !run.campaignId) {
    return run;
  }

  const [campaign, grouped, failedLogs, sentSamples] = await Promise.all([
    prisma.campaign.findUnique({ where: { id: run.campaignId } }),
    prisma.sendLog.groupBy({
      by: ['status'],
      where: { campaignId: run.campaignId },
      _count: { _all: true },
    }),
    prisma.sendLog.findMany({
      where: {
        campaignId: run.campaignId,
        status: { in: [SendStatus.FAILED, SendStatus.BOUNCED, SendStatus.COMPLAINED] },
      },
      select: { recipientEmail: true, status: true, lastError: true },
      take: 25,
    }),
    prisma.sendLog.findMany({
      where: { campaignId: run.campaignId, status: SendStatus.SENT },
      select: { recipientEmail: true, providerMessageId: true, sandboxTarget: true, sentAt: true },
      take: 10,
      orderBy: { sentAt: 'desc' },
    }),
  ]);

  const counts: Record<SendStatus, number> = {
    QUEUED: 0,
    SENT: 0,
    FAILED: 0,
    BOUNCED: 0,
    COMPLAINED: 0,
    SKIPPED: 0,
  };
  for (const row of grouped) {
    counts[row.status] = row._count._all;
  }

  const existingSummary =
    run.summaryData && typeof run.summaryData === 'object' && !Array.isArray(run.summaryData)
      ? (run.summaryData as Record<string, unknown>)
      : {};

  const isDone = isAutomationDispatchComplete(counts.QUEUED, campaign?.status);

  let steps = (run.stepsState as unknown as AutomationStepState[]) || buildInitialSteps();
  const completed = new Set(run.completedSteps);

  const manualAttention: string[] = [];
  const validationSummary = existingSummary.validation as
    | { invalidCount?: number; invalidSamples?: Array<{ value: string; reason: string }> }
    | undefined;
  if (validationSummary?.invalidCount && validationSummary.invalidCount > 0) {
    manualAttention.push(
      `${validationSummary.invalidCount} invalid email entry(s) were skipped during validation.`
    );
  }
  if (counts.FAILED > 0) {
    manualAttention.push(
      `${counts.FAILED} email(s) failed to send. You can click "Retry Failed Emails" or review the errors below.`
    );
  }
  if (counts.BOUNCED > 0) {
    manualAttention.push(`${counts.BOUNCED} email(s) bounced and were added to suppression.`);
  }

  const nextSummary = {
    ...existingSummary,
    delivery: counts,
    failedItems: failedLogs,
    sentSamples,
    manualAttention,
  };

  if (!isDone) {
    steps = updateStep(steps, 'dispatch_and_monitor', {
      status: 'running',
      detail:
        campaign?.status === CampaignStatus.SCHEDULED
          ? `Scheduled for ${campaign.scheduledAt?.toLocaleString()}. ${counts.QUEUED} email(s) queued.`
          : `Sending in progress: ${counts.SENT} sent, ${counts.QUEUED} queued, ${counts.FAILED} failed, ${counts.SKIPPED} skipped.`,
    });

    return prisma.automationRun.update({
      where: { id: run.id },
      data: {
        stepsState: steps as unknown as Prisma.InputJsonValue,
        summaryData: nextSummary as unknown as Prisma.InputJsonValue,
      },
    });
  }

  completed.add('dispatch_and_monitor');
  steps = updateStep(steps, 'dispatch_and_monitor', {
    status: counts.FAILED > 0 && counts.SENT === 0 ? 'failed' : 'done',
    detail: `Completed: ${counts.SENT} sent, ${counts.SKIPPED} skipped, ${counts.FAILED} failed, ${counts.BOUNCED} bounced.`,
    ...(counts.FAILED > 0 && counts.SENT === 0
      ? { error: failedLogs[0]?.lastError || 'All deliveries failed' }
      : { error: undefined }),
  });

  return prisma.automationRun.update({
    where: { id: run.id },
    data: {
      status: AutomationStatus.COMPLETED,
      currentStep: 'completed',
      completedAt: new Date(),
      completedSteps: Array.from(completed),
      stepsState: steps as unknown as Prisma.InputJsonValue,
      summaryData: nextSummary as unknown as Prisma.InputJsonValue,
    },
  });
}

export async function finalizeAutomationRunsForCampaign(campaignId: string): Promise<number> {
  const activeRuns = await prisma.automationRun.findMany({
    where: {
      campaignId,
      status: AutomationStatus.DISPATCHING,
    },
    select: { id: true },
  });

  for (const run of activeRuns) {
    await syncAutomationProgress(run.id);
  }

  return activeRuns.length;
}

export async function retryAutomationRun(runId: string) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }

  // Case 1: Failed during preparation steps -> resume from last incomplete step
  if (run.status === AutomationStatus.FAILED && !run.approvedAt) {
    await prisma.automationRun.update({
      where: { id: run.id },
      data: { status: AutomationStatus.RUNNING, lastError: null },
    });
    return executeAutomationPreparation(run.id);
  }

  // Case 2: Failed or completed with failed recipients -> retry only FAILED send logs
  if (run.campaignId) {
    let steps = (run.stepsState as unknown as AutomationStepState[]) || buildInitialSteps();
    const prevAttempts = steps.find((s) => s.id === 'dispatch_and_monitor')?.attempts ?? 1;
    steps = updateStep(steps, 'dispatch_and_monitor', {
      status: 'running',
      attempts: prevAttempts + 1,
      detail: 'Retrying failed recipients only (already-sent emails will not be duplicated)...',
      error: undefined,
    });

    await prisma.campaign.updateMany({
      where: { id: run.campaignId, status: { in: [CampaignStatus.COMPLETED, CampaignStatus.FAILED] } },
      data: { status: CampaignStatus.DRAFT },
    });

    await prisma.automationRun.update({
      where: { id: run.id },
      data: {
        status: AutomationStatus.DISPATCHING,
        currentStep: 'dispatch_and_monitor',
        lastError: null,
        stepsState: steps as unknown as Prisma.InputJsonValue,
      },
    });

    const summary = await dispatchCampaign(run.campaignId);
    steps = updateStep(steps, 'dispatch_and_monitor', {
      status: summary.queuedCount === 0 ? 'done' : 'running',
      detail:
        summary.queuedCount === 0
          ? 'No failed emails left to retry.'
          : `Re-queued ${summary.queuedCount} failed email(s).`,
    });

    await prisma.automationRun.update({
      where: { id: run.id },
      data: { stepsState: steps as unknown as Prisma.InputJsonValue },
    });

    return syncAutomationProgress(run.id);
  }

  return executeAutomationPreparation(run.id);
}

export async function updateAutomationDraft(
  runId: string,
  patch: {
    subject?: string;
    htmlBody?: string;
    textBody?: string;
    attachments?: AttachmentMetadata[];
    variableValues?: Record<string, string>;
  }
) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }
  if (!canApproveRunStatus(run.status)) {
    throw new AppError(
      409,
      'INVALID_AUTOMATION_STATE',
      'Template and attachments can only be edited while awaiting or pending approval.'
    );
  }
  if (!run.campaignId || !run.templateId || !run.listId) {
    throw new AppError(400, 'MISSING_CAMPAIGN', 'Run draft has not finished preparing yet.');
  }

  const input = run.inputPayload as unknown as AutomationInputPayload;
  const currentTemplate = await prisma.template.findUniqueOrThrow({
    where: { id: run.templateId },
  });
  const currentCampaign = await prisma.campaign.findUniqueOrThrow({
    where: { id: run.campaignId },
  });

  const nextSubject =
    patch.subject !== undefined && patch.subject.trim()
      ? patch.subject.trim()
      : currentCampaign.subjectOverride || currentTemplate.subject;
  const nextHtml =
    patch.htmlBody !== undefined && patch.htmlBody.trim()
      ? sanitizeEmailHtml(patch.htmlBody)
      : sanitizeEmailHtml(currentTemplate.htmlBody);
  const nextText =
    patch.textBody !== undefined
      ? patch.textBody.trim() || htmlToPlainText(nextHtml)
      : htmlToPlainText(nextHtml);
  const nextAttachments =
    patch.attachments !== undefined
      ? mergeAttachmentLists(patch.attachments)
      : mergeAttachmentLists(currentCampaign.attachments, currentTemplate.attachments);

  const variables = extractTemplateVariables(nextSubject, nextHtml, nextText);
  let targetTemplateId = currentTemplate.id;

  if (input.templateSource === 'existing') {
    const createdCopy = await prisma.template.create({
      data: {
        name: `${currentTemplate.name} (Bot Edit)`,
        subject: nextSubject,
        preheader: currentTemplate.preheader,
        attachments: nextAttachments as unknown as Prisma.InputJsonValue,
        htmlBody: nextHtml,
        textBody: nextText,
        variables,
        createdById: run.createdById,
      },
    });
    targetTemplateId = createdCopy.id;
  } else {
    await prisma.template.update({
      where: { id: currentTemplate.id },
      data: {
        subject: nextSubject,
        htmlBody: nextHtml,
        textBody: nextText,
        attachments: nextAttachments as unknown as Prisma.InputJsonValue,
        variables,
      },
    });
  }

  await prisma.campaign.update({
    where: { id: currentCampaign.id },
    data: {
      templateId: targetTemplateId,
      subjectOverride: null,
      attachments: nextAttachments as unknown as Prisma.InputJsonValue,
    },
  });

  const contacts = await prisma.contact.findMany({
    where: { listId: run.listId },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });
  const suppressedRows = await prisma.suppression.findMany({
    where: { email: { in: contacts.map((c) => c.email.toLowerCase()) } },
    select: { email: true },
  });
  const suppressedSet = new Set(suppressedRows.map((s) => s.email.toLowerCase()));
  const sampleContact =
    contacts.find((c) => !suppressedSet.has(c.email.toLowerCase())) || contacts[0];
  const sampleEmail = sampleContact?.email || 'alex@example.com';
  const { unsubscribeUrl } = buildUnsubscribeMetadata(sampleEmail, currentCampaign.id);

  const effectiveVariableValues =
    patch.variableValues !== undefined ? patch.variableValues : input.variableValues;
  const nextInputPayload: AutomationInputPayload =
    patch.variableValues !== undefined
      ? { ...input, variableValues: patch.variableValues }
      : input;

  const sampleVariables = buildContactTemplateVariables(
    sampleContact ?? { email: sampleEmail },
    {
      variableDefaults: effectiveVariableValues,
      unsubscribeUrl,
    }
  );
  const rendered = renderTemplate(
    {
      subject: nextSubject,
      htmlBody: nextHtml,
      textBody: nextText,
      preheader: currentTemplate.preheader,
    },
    sampleVariables
  );

  const existingPreview =
    run.previewData && typeof run.previewData === 'object' && !Array.isArray(run.previewData)
      ? (run.previewData as Record<string, unknown>)
      : {};

  const nextPreview = {
    ...existingPreview,
    templateName:
      input.templateSource === 'existing'
        ? `${currentTemplate.name} (Bot Edit)`
        : currentTemplate.name,
    rawSubject: nextSubject,
    rawHtmlBody: nextHtml,
    rawTextBody: nextText,
    attachments: nextAttachments,
    renderedSubject: rendered.subject,
    renderedHtml: rendered.html,
    renderedText: rendered.text,
  };

  return prisma.automationRun.update({
    where: { id: run.id },
    data: {
      templateId: targetTemplateId,
      inputPayload: nextInputPayload as unknown as Prisma.InputJsonValue,
      previewData: nextPreview as unknown as Prisma.InputJsonValue,
    },
  });
}

export function markStepsCancelled(
  steps: AutomationStepState[],
  nowIso: string = new Date().toISOString()
): AutomationStepState[] {
  return steps.map((step) => {
    if (
      step.status === 'done' ||
      step.status === 'failed' ||
      step.status === 'skipped' ||
      step.status === 'cancelled'
    ) {
      return step;
    }
    if (step.status === 'waiting_approval' || step.status === 'running') {
      return {
        ...step,
        status: 'cancelled',
        detail: 'Cancelled by user',
        updatedAt: nowIso,
      };
    }
    return {
      ...step,
      status: 'skipped',
      detail: 'Skipped after cancellation',
      updatedAt: nowIso,
    };
  });
}

export async function cancelAutomationRun(runId: string) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
  }

  if (run.status === AutomationStatus.COMPLETED || run.status === AutomationStatus.CANCELLED) {
    return run;
  }

  if (run.campaignId) {
    await prisma.campaign.updateMany({
      where: {
        id: run.campaignId,
        status: { in: [CampaignStatus.DRAFT, CampaignStatus.SCHEDULED, CampaignStatus.SENDING] },
      },
      data: { status: CampaignStatus.CANCELLED },
    });
    await prisma.sendLog.updateMany({
      where: { campaignId: run.campaignId, status: SendStatus.QUEUED },
      data: { status: SendStatus.SKIPPED, lastError: 'Automation run cancelled by user' },
    });
  }

  const currentSteps = Array.isArray(run.stepsState)
    ? (run.stepsState as unknown as AutomationStepState[])
    : [];
  const nextSteps = markStepsCancelled(currentSteps);

  return prisma.automationRun.update({
    where: { id: run.id },
    data: {
      status: AutomationStatus.CANCELLED,
      currentStep: 'cancelled',
      stepsState: nextSteps as unknown as Prisma.InputJsonValue,
    },
  });
}

export async function sendAutomationTestEmail(params: {
  runId?: string;
  templateId?: string;
  subject?: string;
  htmlBody?: string;
  recipientEmail?: string;
  userEmail?: string;
  attachments?: AttachmentMetadata[];
  variableValues?: Record<string, string>;
}) {
  const [policy, effectiveEnv] = await Promise.all([
    getDeliveryPolicy(),
    getEffectiveAppEnv(),
  ]);

  const targetEmail = (
    params.recipientEmail?.trim() ||
    effectiveEnv.SANDBOX_REDIRECT_EMAIL ||
    params.userEmail ||
    ''
  )
    .trim()
    .toLowerCase();

  if (!targetEmail || !isValidEmail(targetEmail)) {
    throw new AppError(400, 'INVALID_TEST_EMAIL', 'Please enter a valid recipient email for the test send.');
  }

  let subject = params.subject?.trim() || '';
  let htmlBody = params.htmlBody?.trim() || '';
  let textBody = '';
  let preheader: string | null = null;
  let mergedAttachments = params.attachments ?? [];

  if (params.runId) {
    const run = await prisma.automationRun.findUnique({ where: { id: params.runId } });
    if (!run) {
      throw new AppError(404, 'AUTOMATION_RUN_NOT_FOUND', 'Automation run not found');
    }
    const preview = run.previewData as
      | {
          rawSubject?: string;
          renderedSubject?: string;
          rawHtmlBody?: string;
          renderedHtml?: string;
          rawTextBody?: string;
          attachments?: AttachmentMetadata[];
        }
      | null;
    if (!subject) subject = preview?.rawSubject || preview?.renderedSubject || '';
    if (!htmlBody) htmlBody = preview?.rawHtmlBody || preview?.renderedHtml || '';
    textBody = preview?.rawTextBody || '';
    if (mergedAttachments.length === 0 && Array.isArray(preview?.attachments)) {
      mergedAttachments = preview.attachments;
    }
  } else if (params.templateId && (!subject || !htmlBody)) {
    const tpl = await prisma.template.findUnique({ where: { id: params.templateId } });
    if (!tpl) {
      throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Selected template was not found.');
    }
    if (!subject) subject = tpl.subject;
    if (!htmlBody) htmlBody = tpl.htmlBody;
    textBody = tpl.textBody;
    preheader = tpl.preheader;
    if (mergedAttachments.length === 0) {
      mergedAttachments = mergeAttachmentLists(tpl.attachments);
    }
  }

  if (!subject || !htmlBody) {
    throw new AppError(
      400,
      'TEST_TEMPLATE_INCOMPLETE',
      'Subject and HTML content are required before sending a test email.'
    );
  }

  const sanitizedHtml = sanitizeEmailHtml(htmlBody);
  const safeText = textBody || htmlToPlainText(sanitizedHtml);
  const { unsubscribeUrl, headers } = buildUnsubscribeMetadata(targetEmail, params.runId || 'test-preview');
  const vars = buildContactTemplateVariables(
    {
      email: targetEmail,
      firstName: 'Test',
      lastName: 'User',
      company: effectiveEnv.EMAIL_FROM_NAME,
    },
    {
      variableDefaults: params.variableValues,
      unsubscribeUrl,
    }
  );

  const rendered = renderTemplate(
    {
      subject,
      htmlBody: sanitizedHtml,
      textBody: safeText,
      preheader,
    },
    vars
  );

  const loadedAttachments =
    mergedAttachments.length > 0 ? await loadEmailAttachments(mergedAttachments) : [];

  const provider = await getRuntimeEmailProvider();
  const result = await provider.send({
    from: { name: effectiveEnv.EMAIL_FROM_NAME, email: policy.fromEmail },
    to: { email: targetEmail, name: 'Test Recipient' },
    replyTo: effectiveEnv.EMAIL_REPLY_TO,
    subject: `[TEST] ${rendered.subject}`,
    html: rendered.html,
    text: rendered.text,
    attachments: loadedAttachments,
    headers: {
      ...headers,
      'X-PulseMail-Test-Send': 'true',
    },
  });

  return {
    ok: true,
    targetEmail,
    deliveredTo: result.sandboxTarget || targetEmail,
    sandboxRerouted: result.sandboxRerouted,
    emailMode: policy.emailMode,
    provider: result.provider,
    messageId: result.messageId,
  };
}
