import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidEmail, parseAndValidateCsv } from '../src/services/csvImport';

test('parseAndValidateCsv validates email syntax, deduplicates, and preserves custom columns', () => {
  const csv = [
    'Email Address,First Name,Company,Plan',
    'alice@acme.com,Alice,Acme,Pro',
    'ALICE@acme.com,Alice Dup,Acme,Pro',
    'not-an-email,Bad,Corp,Free',
    ',Empty,Corp,Free',
    'bob@northstar.io,Bob,Northstar,Enterprise',
  ].join('\n');

  const result = parseAndValidateCsv(csv);

  assert.equal(result.totalRows, 5);
  assert.equal(result.validContacts.length, 2);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.invalidRows.length, 2);
  assert.equal(result.validContacts[0].email, 'alice@acme.com');
  assert.equal(result.validContacts[0].firstName, 'Alice');
  assert.deepEqual(result.validContacts[0].customData, { Plan: 'Pro' });
  assert.equal(result.validContacts[1].email, 'bob@northstar.io');
});

test('csvImport reuses strict RFC email validator rules rejecting consecutive dots and single-label domains', () => {
  assert.equal(isValidEmail('alice..bob@acme.com'), false);
  assert.equal(isValidEmail('.alice@acme.com'), false);
  assert.equal(isValidEmail('alice@localhost'), false);
  assert.equal(isValidEmail('alice@acme.com'), true);

  const parsed = parseAndValidateCsv('email\nalice..bob@acme.com\nvalid@example.com');
  assert.equal(parsed.validContacts.length, 1);
  assert.equal(parsed.invalidRows.length, 1);
  assert.match(parsed.invalidRows[0].reason, /dots/i);
});
