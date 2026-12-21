import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkEmailSyntaxAndMetadata,
  detectMxProvider,
  validateEmailList,
} from '../src/services/emailValidator';

test('checkEmailSyntaxAndMetadata validates RFC rules, typos, disposable and role accounts', () => {
  assert.equal(checkEmailSyntaxAndMetadata('Alice <ALICE@Company.COM>').normalized, 'alice@company.com');
  assert.equal(checkEmailSyntaxAndMetadata('bad..dot@company.com').syntaxValid, false);
  assert.equal(checkEmailSyntaxAndMetadata('user@badtld').syntaxValid, false);
  assert.equal(checkEmailSyntaxAndMetadata('user name@company.com').syntaxValid, false);

  const typo = checkEmailSyntaxAndMetadata('ankit@gmial.com');
  assert.equal(typo.syntaxValid, true);
  assert.equal(typo.suggestion, 'ankit@gmail.com');

  const disp = checkEmailSyntaxAndMetadata('temp@mailinator.com');
  assert.equal(disp.disposable, true);

  const role = checkEmailSyntaxAndMetadata('support@company.com');
  assert.equal(role.roleBased, true);
});

test('detectMxProvider classifies major email hosts accurately', () => {
  assert.equal(detectMxProvider('aspmx.l.google.com'), 'Google Workspace / Gmail');
  assert.equal(detectMxProvider('acme-com.mail.protection.outlook.com'), 'Microsoft 365 / Outlook');
  assert.equal(detectMxProvider('mx.zoho.com'), 'Zoho Mail');
});

test('validateEmailList classifies deliverable, risky, undeliverable, duplicates and suppressions', async () => {
  const output = await validateEmailList(
    [
      'alice@company.com',
      'ALICE@company.com',
      'user@gmial.com',
      'burner@mailinator.com',
      'info@company.com',
      'dead@missingdomain.invalid',
      'nullmx@example.com',
      'suppressed@company.com',
      'not-an-email',
    ],
    {
      checkDns: true,
      suppressedEmails: new Set(['suppressed@company.com']),
      domainResolver: async (domain) => {
        if (domain === 'company.com') {
          return { dnsMx: 'valid', mxProvider: 'Google Workspace / Gmail' };
        }
        if (domain === 'mailinator.com') {
          return { dnsMx: 'valid', mxProvider: 'mailinator.com' };
        }
        if (domain === 'example.com') {
          return { dnsMx: 'null_mx', reason: 'Null MX published' };
        }
        return { dnsMx: 'nxdomain', reason: 'Domain does not exist in DNS' };
      },
    }
  );

  assert.equal(output.summary.total, 9);
  assert.equal(output.summary.duplicateCount, 1);
  assert.equal(output.summary.deliverable, 1);
  assert.equal(output.summary.risky, 3); // typo, disposable, role
  assert.equal(output.summary.undeliverable, 4); // dead domain, null mx, suppressed, bad syntax
  assert.equal(output.summary.suppressedCount, 1);
  assert.equal(output.summary.typoCount, 1);
  assert.equal(output.summary.disposableCount, 1);
  assert.equal(output.summary.roleBasedCount, 1);
});

test('fake usernames and reserved test domains are flagged accurately', async () => {
  const output = await validateEmailList(
    [
      'fake123@gmail.com',
      'testuser@yahoo.com',
      'bcdfghjklmnp@gmail.com',
      'person@example.com',
      'ankit.patel@gmail.com',
    ],
    {
      checkDns: true,
      domainResolver: async (domain) => {
        if (domain === 'example.com') {
          return { dnsMx: 'null_mx', reason: 'Reserved test domain' };
        }
        return { dnsMx: 'valid', mxProvider: 'Google Workspace / Gmail' };
      },
    }
  );

  const byEmail = new Map(output.results.map((r) => [r.normalized, r]));
  assert.equal(byEmail.get('fake123@gmail.com')?.status, 'risky');
  assert.equal(byEmail.get('testuser@yahoo.com')?.status, 'risky');
  assert.equal(byEmail.get('bcdfghjklmnp@gmail.com')?.status, 'risky');
  assert.equal(byEmail.get('person@example.com')?.status, 'undeliverable');
  assert.equal(byEmail.get('ankit.patel@gmail.com')?.status, 'deliverable');
  assert.equal(output.summary.suspiciousCount, 3);
});
