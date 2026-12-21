import test from 'node:test';
import assert from 'node:assert/strict';
import { CampaignStatus } from '@prisma/client';
import {
  extractEmailToken,
  isAutomationDispatchComplete,
  markStepsCancelled,
  parseAutomationRecipients,
  parseManualEmailAddress,
} from '../src/services/automationEngine';
import { inferColumnMapping, parseAndValidateCsv } from '../src/services/csvImport';

test('extractEmailToken normalizes display-name and plain emails', () => {
  assert.equal(extractEmailToken('Alice Chen <ALICE@Acme.COM>'), 'alice@acme.com');
  assert.equal(extractEmailToken('  Bob@Northstar.IO  '), 'bob@northstar.io');
});

test('parseAutomationRecipients merges CSV and manual emails, deduplicates, and flags invalid rows', () => {
  const csv = [
    'email,first_name,company',
    'alice@acme.com,Alice,Acme',
    'bad-csv-email,Bad,Corp',
  ].join('\n');
  const manual = 'ALICE@acme.com, bob@northstar.io\nnot-valid, Charlie <charlie@demo.org>';

  const result = parseAutomationRecipients(csv, manual);

  assert.equal(result.totalRaw, 6);
  assert.equal(result.validContacts.length, 3);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.invalidEntries.length, 2);
  assert.deepEqual(
    result.validContacts.map((c) => c.email),
    ['alice@acme.com', 'bob@northstar.io', 'charlie@demo.org']
  );
});

test('markStepsCancelled preserves completed steps and marks waiting/running steps cancelled', () => {
  const steps = markStepsCancelled(
    [
      { id: 'validate_recipients', label: 'Validate', status: 'done', detail: '3 ok', attempts: 1, updatedAt: 't0' },
      { id: 'prepare_list', label: 'List', status: 'done', detail: 'Saved', attempts: 1, updatedAt: 't0' },
      { id: 'prepare_template', label: 'Template', status: 'done', attempts: 1, updatedAt: 't0' },
      { id: 'prepare_campaign_preview', label: 'Preview', status: 'done', attempts: 1, updatedAt: 't0' },
      { id: 'approval_gate', label: 'Approval', status: 'waiting_approval', detail: 'Needs review', attempts: 1, updatedAt: 't0' },
      { id: 'dispatch_and_monitor', label: 'Send', status: 'pending', attempts: 0, updatedAt: 't0' },
    ],
    't1'
  );

  assert.equal(steps[0].status, 'done');
  assert.equal(steps[3].status, 'done');
  assert.equal(steps[4].status, 'cancelled');
  assert.equal(steps[4].detail, 'Cancelled by user');
  assert.equal(steps[5].status, 'skipped');
});

test('isAutomationDispatchComplete waits until campaign reaches terminal status and queued count is 0', () => {
  assert.equal(isAutomationDispatchComplete(0, CampaignStatus.SENDING), false);
  assert.equal(isAutomationDispatchComplete(0, CampaignStatus.SCHEDULED), false);
  assert.equal(isAutomationDispatchComplete(0, CampaignStatus.DRAFT), false);
  assert.equal(isAutomationDispatchComplete(2, CampaignStatus.COMPLETED), false);
  assert.equal(isAutomationDispatchComplete(0, CampaignStatus.COMPLETED), true);
  assert.equal(isAutomationDispatchComplete(0, CampaignStatus.FAILED), true);
  assert.equal(isAutomationDispatchComplete(0, CampaignStatus.CANCELLED), true);
});

test('csvImport inferColumnMapping and parseAndValidateCsv handle name/full_name and company_name/business_name columns', () => {
  const mapping = inferColumnMapping(['Email', 'Name', 'Business Name']);
  assert.equal(mapping.email, 'Email');
  assert.equal(mapping.firstName, 'Name');
  assert.equal(mapping.lastName, undefined);
  assert.equal(mapping.company, 'Business Name');

  const csv = [
    'Email,Name,company_name,Role',
    'ravi@northwind.com,Ravi Kumar,Northwind Global,Director',
    'single@northwind.com,Priya,Northwind Global,Lead',
  ].join('\n');

  const parsed = parseAndValidateCsv(csv);
  assert.equal(parsed.validContacts.length, 2);
  assert.equal(parsed.validContacts[0].firstName, 'Ravi');
  assert.equal(parsed.validContacts[0].lastName, 'Kumar');
  assert.equal(parsed.validContacts[0].company, 'Northwind Global');
  assert.equal(parsed.validContacts[0].customData.name, 'Ravi Kumar');
  assert.equal(parsed.validContacts[0].customData.full_name, 'Ravi Kumar');
  assert.equal(parsed.validContacts[0].customData.Role, 'Director');

  assert.equal(parsed.validContacts[1].firstName, 'Priya');
  assert.equal(parsed.validContacts[1].lastName, null);
  assert.equal(parsed.validContacts[1].customData.name, 'Priya');
});

test('parseAutomationRecipients extracts display name from manual emails like "Alice Smith <alice@acme.com>"', () => {
  const result = parseAutomationRecipients(
    undefined,
    'Alice Smith <alice@acme.com>, "Bob Lee" <bob@northstar.io>, plain@example.com'
  );

  assert.equal(result.validContacts.length, 3);
  assert.equal(result.validContacts[0].email, 'alice@acme.com');
  assert.equal(result.validContacts[0].firstName, 'Alice');
  assert.equal(result.validContacts[0].lastName, 'Smith');
  assert.deepEqual(result.validContacts[0].customData, {
    name: 'Alice Smith',
    full_name: 'Alice Smith',
  });

  assert.equal(result.validContacts[1].email, 'bob@northstar.io');
  assert.equal(result.validContacts[1].firstName, 'Bob');
  assert.equal(result.validContacts[1].lastName, 'Lee');

  assert.equal(result.validContacts[2].email, 'plain@example.com');
  assert.equal(result.validContacts[2].firstName, null);
  assert.equal(result.validContacts[2].lastName, null);
  assert.deepEqual(result.validContacts[2].customData, {});
});

test('parseManualEmailAddress and parseAutomationRecipients handle quoted commas, newlines, semicolons, and invalid entries', () => {
  assert.deepEqual(parseManualEmailAddress('"Doe, Jane" <jane@example.com>'), {
    name: 'Doe, Jane',
    email: 'jane@example.com',
  });
  assert.deepEqual(parseManualEmailAddress('Bob <bob@acme.io>'), {
    name: 'Bob',
    email: 'bob@acme.io',
  });
  assert.deepEqual(parseManualEmailAddress('plain@acme.io'), {
    name: null,
    email: 'plain@acme.io',
  });

  const input = [
    'plain@example.com',
    'Alice Smith <alice@acme.com>, "Doe, Jane" <jane@example.com>',
    'semi@example.org; "Lee, Marcus" <marcus@northstar.io>',
    'not-an-email',
    '"Broken, Name" <invalid-addr>',
  ].join('\n');

  const result = parseAutomationRecipients(undefined, input);

  assert.equal(result.totalRaw, 7);
  assert.equal(result.validContacts.length, 5);
  assert.equal(result.invalidEntries.length, 2);
  assert.deepEqual(
    result.validContacts.map((c) => c.email),
    [
      'plain@example.com',
      'alice@acme.com',
      'jane@example.com',
      'semi@example.org',
      'marcus@northstar.io',
    ]
  );

  const jane = result.validContacts.find((c) => c.email === 'jane@example.com');
  assert.equal(jane?.firstName, 'Jane');
  assert.equal(jane?.lastName, 'Doe');
  assert.equal(jane?.customData.name, 'Doe, Jane');
  assert.equal(jane?.customData.full_name, 'Doe, Jane');
});
