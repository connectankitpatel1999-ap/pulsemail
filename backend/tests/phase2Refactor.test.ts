import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAudienceSubmission,
  buildVariableChips,
  canAdvanceFromAudience,
  canAdvanceFromContent,
  getDisplaySteps,
  mapAutomationErrorCode,
  mapPipelineToPlainStatus,
  mergeVariableFallbacks,
  nextWizardStep,
  prevWizardStep,
} from '../../frontend/src/features/automation/automationWizardHelpers';
import {
  applyVariablesToText,
  resolvePreviewWithVariables,
} from '../../frontend/src/lib/templateVariables';
import type { AutomationRun } from '../../frontend/src/types';

test('wizard step transitions obey prerequisites and boundaries', () => {
  assert.equal(
    canAdvanceFromAudience('csv', { csvFile: null, manualEmails: '', existingListId: '' }),
    false
  );
  assert.equal(
    canAdvanceFromAudience('manual', {
      csvFile: null,
      manualEmails: 'alice@example.com',
      existingListId: '',
    }),
    true
  );

  // Audience gate + nextWizardStep(1) -> 2
  assert.equal(
    canAdvanceFromAudience('list', { csvFile: null, manualEmails: '', existingListId: '' }),
    false
  );
  assert.equal(
    canAdvanceFromAudience('list', { csvFile: null, manualEmails: '', existingListId: 'list-1' }),
    true
  );
  assert.equal(nextWizardStep(1), 2);

  // Content gate + nextWizardStep(2) -> 3
  assert.equal(
    canAdvanceFromContent({
      templateSource: 'auto',
      existingTemplateId: '',
      autoPrompt: '',
      baseTemplateId: '',
      uploadedSubject: '',
      templateFile: null,
    }).ok,
    false
  );
  assert.equal(
    canAdvanceFromContent({
      templateSource: 'auto',
      existingTemplateId: '',
      autoPrompt: 'Product launch outreach',
      baseTemplateId: '',
      uploadedSubject: '',
      templateFile: null,
    }).ok,
    true
  );
  assert.equal(nextWizardStep(2), 3);

  // Back navigation clamps at 1
  assert.equal(prevWizardStep(3), 2);
  assert.equal(prevWizardStep(2), 1);
  assert.equal(prevWizardStep(1), 1);
});

test('tab-based audience payload builder enforces single source of truth (prevents AMBIGUOUS_RECIPIENT_SOURCE)', () => {
  const fakeFile = { name: 'leads.csv', size: 120 } as File;

  const csvPayload = buildAudienceSubmission('csv', {
    csvFile: fakeFile,
    manualEmails: 'stale@example.com',
    existingListId: 'stale-list-id',
  });
  assert.equal(csvPayload.ok, true);
  assert.equal(csvPayload.csvFile, fakeFile);
  assert.equal(csvPayload.manualEmails, undefined);
  assert.equal(csvPayload.existingListId, undefined);

  const manualPayload = buildAudienceSubmission('manual', {
    csvFile: fakeFile,
    manualEmails: '  bob@example.com ',
    existingListId: 'stale-list-id',
  });
  assert.equal(manualPayload.ok, true);
  assert.equal(manualPayload.csvFile, undefined);
  assert.equal(manualPayload.manualEmails, 'bob@example.com');
  assert.equal(manualPayload.existingListId, undefined);

  const listPayload = buildAudienceSubmission('list', {
    csvFile: fakeFile,
    manualEmails: 'stale@example.com',
    existingListId: 'list-99',
  });
  assert.equal(listPayload.ok, true);
  assert.equal(listPayload.csvFile, undefined);
  assert.equal(listPayload.manualEmails, undefined);
  assert.equal(listPayload.existingListId, 'list-99');
});

test('backend error codes and 6-step pipeline states map cleanly to plain-language UI statuses', () => {
  assert.match(mapAutomationErrorCode('AMBIGUOUS_RECIPIENT_SOURCE'), /only one audience source/i);
  assert.match(mapAutomationErrorCode('INVALID_ATTACHMENTS'), /re-upload the files/i);
  assert.match(mapAutomationErrorCode('NO_VALID_RECIPIENTS'), /no valid email addresses/i);

  const awaitingRun = {
    status: 'AWAITING_APPROVAL',
    currentStep: 5,
    stepsState: [
      { id: 'validate_recipients', label: 'Validate Recipients', status: 'done' },
      { id: 'prepare_list', label: 'Prepare Recipient List', status: 'done' },
      { id: 'prepare_template', label: 'Prepare Template', status: 'done' },
      { id: 'prepare_campaign_preview', label: 'Prepare Campaign Preview', status: 'done' },
      { id: 'approval_gate', label: 'Approval Gate', status: 'waiting_approval' },
      { id: 'dispatch_and_monitor', label: 'Dispatch & Monitor', status: 'pending' },
    ],
  } as AutomationRun;

  assert.equal(mapPipelineToPlainStatus(awaitingRun).label, 'Awaiting approval');
  assert.equal(getDisplaySteps(awaitingRun).length, 6);

  const preparingRun = {
    status: 'RUNNING',
    currentStep: 2,
    stepsState: [
      { id: 'validate_recipients', label: 'Validate Recipients', status: 'done' },
      { id: 'prepare_list', label: 'Prepare Recipient List', status: 'running' },
    ],
  } as AutomationRun;
  assert.equal(mapPipelineToPlainStatus(preparingRun).label, 'Preparing…');

  const readyToReviewRun = {
    status: 'RUNNING',
    currentStep: 4,
    stepsState: [
      { id: 'prepare_campaign_preview', label: 'Prepare Campaign Preview', status: 'running' },
    ],
  } as AutomationRun;
  assert.equal(mapPipelineToPlainStatus(readyToReviewRun).label, 'Ready to review');

  const sendingRun = {
    status: 'DISPATCHING',
    currentStep: 6,
    stepsState: [
      { id: 'approval_gate', label: 'Approval Gate', status: 'done' },
      { id: 'dispatch_and_monitor', label: 'Dispatch & Monitor', status: 'running' },
    ],
  } as AutomationRun;
  assert.equal(mapPipelineToPlainStatus(sendingRun).label, 'Sending…');

  const doneRun = {
    status: 'COMPLETED',
    currentStep: 6,
    stepsState: [{ id: 'dispatch_and_monitor', label: 'Dispatch & Monitor', status: 'done' }],
  } as AutomationRun;
  assert.equal(mapPipelineToPlainStatus(doneRun).label, 'Completed');
});

test('variable fallback merging preserves core defaults, custom CSV columns, and inline overrides', () => {
  const merged = mergeVariableFallbacks(
    { first_name: 'Friend', company: 'Pulse Corp' },
    'Hi {{first_name}} at {{company}} ({{role|Leader}})',
    '<p>Welcome to {{city|New York}}.</p>'
  );
  assert.equal(merged.first_name, 'Friend');
  assert.equal(merged.company, 'Pulse Corp');
  assert.equal(merged.role, 'Leader');
  assert.equal(merged.city, 'New York');

  const chips = buildVariableChips(
    merged,
    'Hi {{first_name}}',
    '<p>{{company}} {{plan}}</p>',
    ['tier', 'company']
  );
  const keys = chips.map((c) => c.key);
  assert.ok(keys.includes('first_name'));
  assert.ok(keys.includes('company'));
  assert.ok(keys.includes('plan'));
  assert.ok(keys.includes('tier'));
  assert.equal(chips.find((c) => c.key === 'tier')?.isCore, false);
  assert.equal(chips.find((c) => c.key === 'first_name')?.isCore, true);

  const updatedText = applyVariablesToText('Hello {{first_name|there}}, welcome to {{plan}}', {
    first_name: 'Friend',
    plan: 'Pro',
  });
  assert.equal(updatedText, 'Hello {{first_name|Friend}}, welcome to {{plan|Pro}}');

  const preview = resolvePreviewWithVariables(updatedText, {
    first_name: 'Friend',
    plan: 'Pro',
  });
  assert.equal(preview, 'Hello Friend, welcome to Pro');
});
