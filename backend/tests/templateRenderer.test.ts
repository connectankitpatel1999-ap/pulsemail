import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertNoUnresolvedPlaceholders,
  buildContactTemplateVariables,
  DEFAULT_MISSING_VAR_FALLBACKS,
  extractTemplateVariables,
  findUnresolvedPlaceholders,
  htmlToPlainText,
  normalizeVariableKey,
  renderTemplate,
} from '../src/services/templateRenderer';

test('extractTemplateVariables ignores unsubscribe_url and deduplicates', () => {
  const vars = extractTemplateVariables(
    'Hello {{first_name}}',
    '<p>Welcome {{first_name}} from {{company}}! <a href="{{unsubscribe_url}}">Unsub</a></p>',
    'Welcome {{first_name}} at {{company}}'
  );
  assert.deepEqual(vars, ['company', 'first_name']);
});

test('renderTemplate escapes HTML values in htmlBody and generates plain text fallback', () => {
  const rendered = renderTemplate(
    {
      subject: 'Hi {{first_name}}',
      htmlBody: '<p>Hello {{first_name}} at {{company}}</p>',
    },
    {
      first_name: '<script>alert(1)</script>',
      company: 'Acme & Co',
    }
  );

  assert.equal(rendered.subject, 'Hi <script>alert(1)</script>');
  assert.equal(rendered.html, '<p>Hello &lt;script&gt;alert(1)&lt;/script&gt; at Acme &amp; Co</p>');
  assert.equal(rendered.text, 'Hello <script>alert(1)</script> at Acme & Co');
});

test('htmlToPlainText strips markup cleanly', () => {
  const txt = htmlToPlainText('<h1>Update</h1><p>Click <a href="https://example.com">here</a>.</p>');
  assert.match(txt, /UPDATE/i);
  assert.match(txt, /https:\/\/example\.com/);
});

test('renderTemplate adds a hidden, personalized inbox preheader', () => {
  const rendered = renderTemplate({ subject: 'Welcome', htmlBody: '<p>Hello</p>', preheader: 'Hi {{first_name}}' }, { first_name: 'Alex' });
  assert.match(rendered.html, /display:none!important/);
  assert.match(rendered.html, /Hi Alex/);
  assert.match(rendered.html, /<p>Hello<\/p>/);
});

test('htmlToPlainText skips hidden preheader blocks and interpolates {$unsubscribe}', () => {
  const html =
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Hidden preview text</div><p>Main message</p><a href="{$unsubscribe}">Unsubscribe</a>';
  const plain = htmlToPlainText(html);
  assert.equal(plain.includes('Hidden preview text'), false);
  assert.match(plain, /Main message/);

  const rendered = renderTemplate(
    { subject: 'Test', htmlBody: html },
    { unsubscribe_url: 'https://example.com/unsub' }
  );
  assert.match(rendered.html, /https:\/\/example\.com\/unsub/);
});

test('P1-3: renderTemplate resolves {{var|fallback}} syntax when missing or empty', () => {
  const tpl = {
    subject: 'Hello {{first_name|there}}',
    htmlBody: '<p>Hi {{first_name | there}}, welcome from {{company|our team}}.</p>',
  };

  assert.deepEqual(extractTemplateVariables(tpl.subject, tpl.htmlBody), ['company', 'first_name']);

  const renderedEmpty = renderTemplate(tpl, { first_name: '', company: '   ' });
  assert.equal(renderedEmpty.subject, 'Hello there');
  assert.equal(renderedEmpty.html, '<p>Hi there, welcome from our team.</p>');
  assert.equal(renderedEmpty.text, 'Hi there, welcome from our team.');

  const renderedPresent = renderTemplate(tpl, { first_name: 'Alice', company: 'Northwind <Global>' });
  assert.equal(renderedPresent.subject, 'Hello Alice');
  assert.equal(renderedPresent.html, '<p>Hi Alice, welcome from Northwind &lt;Global&gt;.</p>');
});

test('P1-3: renderTemplate auto-injects visible HTML and text unsubscribe footer when omitted', () => {
  const rendered = renderTemplate(
    {
      subject: 'Newsletter',
      htmlBody: '<html><body><p>Latest news</p></body></html>',
    },
    { unsubscribe_url: 'https://mail.example.com/api/unsubscribe/tok123' }
  );
  assert.match(rendered.html, /<a href="https:\/\/mail\.example\.com\/api\/unsubscribe\/tok123"/);
  assert.match(rendered.html, /Unsubscribe in one click/);
  assert.ok(rendered.html.indexOf('Unsubscribe in one click') < rendered.html.indexOf('</body>'));
  assert.match(rendered.text, /Unsubscribe in one click: https:\/\/mail\.example\.com\/api\/unsubscribe\/tok123/);
});

test('P1-3: findUnresolvedPlaceholders & assertNoUnresolvedPlaceholders reject [Placeholder] and REPLACE_WITH_* while ignoring MSO conditionals and CSS', () => {
  const hits = findUnresolvedPlaceholders({
    subject: 'Intro for [COMPANY_NAME]',
    htmlBody:
      '<!--[if mso]><table><tr><td><![endif]--><style>a[style]{color:red}</style><p>Hi [Your Name], book at <a href="[CALENDLY_LINK]">link</a> or use REPLACE_WITH_CODE.</p><!--[if mso]></td></tr></table><![endif]-->',
  });
  assert.ok(hits.includes('[COMPANY_NAME]'));
  assert.ok(hits.includes('[Your Name]'));
  assert.ok(hits.includes('[CALENDLY_LINK]'));
  assert.ok(hits.includes('REPLACE_WITH_CODE'));
  assert.equal(hits.some((h) => h.includes('if mso')), false);
  assert.equal(hits.some((h) => h.includes('style')), false);

  assert.throws(
    () =>
      assertNoUnresolvedPlaceholders({
        subject: 'Meet [Company Name]',
        htmlBody: '<p>Hi</p>',
      }),
    /unresolved placeholder/i
  );

  const clean = findUnresolvedPlaceholders({
    subject: '[SANDBOX -> a@b.com] Hello {{first_name|there}}',
    htmlBody: '<!--[if mso]><div><![endif]--><table role="presentation"><tr><td><p>Welcome to PulseMail!</p></td></tr></table>',
  });
  assert.deepEqual(clean, []);
});

test('assertNoUnresolvedPlaceholders allows real Northwind anchor URLs in HTML and plain-text [https://...] links', () => {
  const html =
    '<!DOCTYPE html><html><body><p>Curated corporate hampers.</p><a href="https://northwind-demo.com/products">Explore Gifting Options</a><a href="{{unsubscribe_url}}">Unsubscribe</a></body></html>';
  const textBody = htmlToPlainText(html);

  assert.doesNotThrow(() =>
    assertNoUnresolvedPlaceholders({
      subject: 'Curated Corporate Gifting for {{company|your team}}',
      htmlBody: html,
      textBody,
    })
  );
  assert.deepEqual(findUnresolvedPlaceholders({ htmlBody: html, textBody }), []);
});

test('renderTemplate places preheader inside <body> (not before DOCTYPE), strips CRLF from subject, and blocks unsafe URL vars', () => {
  const rendered = renderTemplate(
    {
      subject: "Hello {{first_name}}\r\nBcc: evil@attacker.com",
      preheader: 'Curated hampers for {{company}}',
      htmlBody:
        '<!DOCTYPE html><html><body style="margin:0"><p>Hi {{first_name}}</p><a href="{{cta_link}}">View</a></body></html>',
    },
    {
      first_name: 'Ankit',
      company: 'Northwind',
      cta_link: 'javascript:alert(1)',
      unsubscribe_url: 'https://northwind-demo.com/unsub',
    }
  );

  assert.ok(rendered.html.startsWith('<!DOCTYPE html>'));
  assert.equal(rendered.html.indexOf('data-preheader="1"') > rendered.html.indexOf('<body'), true);
  assert.equal(rendered.subject.includes('\r') || rendered.subject.includes('\n'), false);
  assert.equal(rendered.subject, 'Hello Ankit Bcc: evil@attacker.com');
  assert.equal(rendered.html.includes('javascript:'), false);
  assert.match(rendered.html, /href="#"/);
});

test('extractTemplateVariables supports spaced variable names like {{company name}} and {{first name}}', () => {
  const vars = extractTemplateVariables(
    'Partnership with {{company name}}',
    '<p>Hi {{ first name }}, welcome to {{company_name}} and {{unsubscribe_url}}</p>'
  );
  assert.deepEqual(vars, ['company name', 'company_name', 'first name']);
  assert.equal(normalizeVariableKey('Company Name'), 'company_name');
  assert.equal(normalizeVariableKey('first-name'), 'first_name');
});

test('buildContactTemplateVariables + renderTemplate never leave missing name or company blank and preserve aliases', () => {
  const missingVars = buildContactTemplateVariables({ email: 'Lead@Example.COM' });
  assert.equal(missingVars.email, 'lead@example.com');
  assert.equal(missingVars.first_name, DEFAULT_MISSING_VAR_FALLBACKS.first_name);
  assert.equal(missingVars.name, 'there');
  assert.equal(missingVars.company, 'your company');
  assert.equal(missingVars.company_name, 'your company');
  assert.equal(missingVars['company name'], 'your company');
  assert.equal(missingVars.last_name, '');

  const renderedMissing = renderTemplate(
    {
      subject: 'Hello {{first_name}} from {{company name}}',
      htmlBody: '<p>Hi {{name}}, reaching out to {{company_name}}. Last: {{last_name}}</p>',
    },
    missingVars
  );
  assert.equal(renderedMissing.subject, 'Hello there from your company');
  assert.equal(renderedMissing.html, '<p>Hi there, reaching out to your company. Last: </p>');

  const aliasedVars = buildContactTemplateVariables({
    email: 'ravi@northwind.com',
    firstName: 'Ravi',
    lastName: 'Kumar',
    customData: { 'Company Name': 'Northwind Global', 'Role Title': 'Founder' },
  });
  const renderedAliased = renderTemplate(
    {
      subject: 'Hi {{firstName}} at {{company name}}',
      htmlBody: '<p>{{full_name}} ({{role_title}}) - {{company}}</p>',
    },
    aliasedVars
  );
  assert.equal(renderedAliased.subject, 'Hi Ravi at Northwind Global');
  assert.equal(renderedAliased.html, '<p>Ravi Kumar (Founder) - Northwind Global</p>');
});

test('renderTemplate honors precedence: contact value > variableDefaults/overrides > {{var|inlineFallback}} > default fallback', () => {
  const tpl = {
    subject: 'Hi {{first_name|Friend}} from {{company|our team}}',
    htmlBody: '<p>Hey {{name|Partner}}, {{company name}}</p>',
  };

  // Contact missing both -> inlineFallback ("Friend", "our team", "Partner") beats built-in "there",
  // while {{company name}} (no inline fallback) gets built-in "your company"
  const noOverrides = buildContactTemplateVariables({ email: 'a@b.com' });
  const r1 = renderTemplate(tpl, noOverrides);
  assert.equal(r1.subject, 'Hi Friend from our team');
  assert.equal(r1.html, '<p>Hey Partner, your company</p>');

  // User-assigned variableDefaults beat inlineFallback and mirror company -> company_name
  const withDefaults = buildContactTemplateVariables(
    { email: 'a@b.com' },
    { variableDefaults: { first_name: 'Guest', company: 'Northwind' } }
  );
  const r2 = renderTemplate(tpl, withDefaults);
  assert.equal(r2.subject, 'Hi Guest from Northwind');
  assert.equal(r2.html, '<p>Hey Guest, Northwind</p>');

  // Real contact values beat variableDefaults and inlineFallback
  const withContact = buildContactTemplateVariables(
    { email: 'a@b.com', firstName: 'Ankit', company: 'Acme Corp' },
    { variableDefaults: { first_name: 'Guest', company: 'Northwind' } }
  );
  const r3 = renderTemplate(tpl, withContact);
  assert.equal(r3.subject, 'Hi Ankit from Acme Corp');
  assert.equal(r3.html, '<p>Hey Ankit, Acme Corp</p>');

  // Explicit variableOverrides option on renderTemplate beats inlineFallback when contact value is blank
  const r4 = renderTemplate(
    { subject: 'Hi {{first_name|Friend}}', htmlBody: '<p>{{company name}}</p>' },
    { first_name: '' },
    { variableOverrides: { first_name: 'Sam' } }
  );
  assert.equal(r4.subject, 'Hi Sam');
  assert.equal(r4.html, '<p>your company</p>');
});
