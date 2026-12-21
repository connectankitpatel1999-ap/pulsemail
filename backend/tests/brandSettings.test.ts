import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBrandSignatureToHtml,
  applyBrandSignatureToText,
  buildBrandSignatureHtml,
  DEFAULT_BRAND_SETTINGS,
  validateBrandSettingsInput,
} from '../src/services/brandSettings';
import { generateTemplateDraft } from '../src/services/templateGenerator';

test('validateBrandSettingsInput enforces required fields and rejects empty custom attributes', () => {
  const invalidCore = validateBrandSettingsInput({
    ...DEFAULT_BRAND_SETTINGS,
    whatsappNumber: '   ',
  });
  assert.equal(invalidCore.valid, false);
  assert.ok(invalidCore.errors.some((e) => /WhatsApp Number/i.test(e)));

  const invalidLinkAttr = validateBrandSettingsInput({
    ...DEFAULT_BRAND_SETTINGS,
    attributes: [
      { id: '1', label: 'Catalog', value: 'View PDF', kind: 'link', url: '' },
    ],
  });
  assert.equal(invalidLinkAttr.valid, false);
  assert.ok(invalidLinkAttr.errors.some((e) => /URL is required/i.test(e)));

  const invalidBlankAttr = validateBrandSettingsInput({
    ...DEFAULT_BRAND_SETTINGS,
    attributes: [
      { id: '1', label: '', value: 'Corporate Desk', kind: 'text' },
    ],
  });
  assert.equal(invalidBlankAttr.valid, false);
  assert.ok(invalidBlankAttr.errors.some((e) => /Label is required/i.test(e)));

  const validCustom = validateBrandSettingsInput({
    ...DEFAULT_BRAND_SETTINGS,
    attributes: [
      { id: '1', label: 'Headquarters', value: 'Ahmedabad, India', kind: 'text' },
      { id: '2', label: 'Catalog', value: 'Browse Catalog', kind: 'link', url: 'northwind-demo.com/products' },
    ],
  });
  assert.equal(validCustom.valid, true);
  assert.equal(validCustom.normalized?.attributes.length, 2);
  assert.equal(validCustom.normalized?.attributes[1].url, 'https://northwind-demo.com/products');
});

test('buildBrandSignatureHtml & applyBrandSignatureToHtml embed Best Regards, Team Northwind Global and WhatsApp link idempotently', () => {
  const customSettings = {
    ...DEFAULT_BRAND_SETTINGS,
    attributes: [
      { id: '1', label: 'GST / Trade Desk', value: 'Verified B2B Supplier', kind: 'text' as const },
      { id: '2', label: 'LinkedIn', value: 'Northwind Global', kind: 'link' as const, url: 'https://linkedin.com/company/northwind-demo' },
    ],
  };

  const sigHtml = buildBrandSignatureHtml(customSettings);
  assert.ok(sigHtml.includes('Best Regards,<br/>Team Northwind Global'));
  assert.ok(sigHtml.includes('https://wa.me/917024804838'));
  assert.ok(sigHtml.includes('WhatsApp Us: +91 70248 04838'));
  assert.ok(sigHtml.includes('Verified B2B Supplier'));
  assert.ok(sigHtml.includes('https://linkedin.com/company/northwind-demo'));

  const baseEmail = `<!DOCTYPE html><html><body>
    <p>Hello {{first_name}}, check out our new collection.</p>
    <p>Warm regards,<br/>The Northwind Global Team</p>
    <hr /><p>Prefer not to receive these emails? <a href="{{unsubscribe_url}}">Unsubscribe</a></p>
  </body></html>`;

  const once = applyBrandSignatureToHtml(baseEmail, customSettings);
  const twice = applyBrandSignatureToHtml(once, {
    ...customSettings,
    whatsappNumber: '+91 99999 11111',
  });

  // Unsubscribe footer stays AFTER signature, no double signatures, duplicate generic sign-off stripped
  assert.equal((twice.match(/data-northwind-signature="true"/g) || []).length, 1);
  assert.ok(twice.includes('WhatsApp Us: +91 99999 11111'));
  assert.ok(!twice.includes('WhatsApp Us: +91 70248 04838'));
  assert.ok(!twice.includes('The Northwind Global Team'));
  assert.ok(twice.indexOf('data-northwind-signature="true"') < twice.indexOf('{{unsubscribe_url}}'));

  const directNoteHtml = `<!DOCTYPE html><html><body>
    <p>Quick question about Q4 hampers.</p>
    <p>Best, Team Northwind Global</p>
    <p>If you prefer not to receive these notes, <a href="{{unsubscribe_url}}">unsubscribe here</a>.</p>
  </body></html>`;
  const directSigned = applyBrandSignatureToHtml(directNoteHtml, customSettings);
  assert.ok(!directSigned.includes('Best, Team Northwind Global'));
  assert.ok(
    directSigned.indexOf('data-northwind-signature="true"') <
      directSigned.indexOf('If you prefer not to receive these notes')
  );

  const textResult = applyBrandSignatureToText('Hi {{first_name}},\nQuick update.\n\nUnsubscribe: {{unsubscribe_url}}', customSettings);
  assert.ok(textResult.includes('Best Regards,\nTeam Northwind Global'));
  assert.ok(textResult.includes('WhatsApp (+91 70248 04838): https://wa.me/917024804838'));
  assert.ok(textResult.indexOf('Team Northwind Global') < textResult.indexOf('Unsubscribe: {{unsubscribe_url}}'));
});

test('generateTemplateDraft automatically embeds passed BrandSettings signature & custom attributes', () => {
  const customSettings = {
    ...DEFAULT_BRAND_SETTINGS,
    signatureText: 'Best Regards,\nTeam Northwind Global',
    whatsappNumber: '+91 70248 04838',
    whatsappUrl: 'https://wa.me/917024804838',
    attributes: [
      { id: 'desk', label: 'Dispatch SLA', value: '48-Hour Pan-India Dispatch', kind: 'text' as const },
    ],
  };

  const draft = generateTemplateDraft({
    prompt: 'Write a Diwali gifting campaign email for HR leaders on a colored Northwind theme',
    brandSettings: customSettings,
  });

  assert.ok(draft.htmlBody.includes('Best Regards,<br/>Team Northwind Global'));
  assert.ok(draft.htmlBody.includes('https://wa.me/917024804838'));
  assert.ok(draft.htmlBody.includes('48-Hour Pan-India Dispatch'));
  assert.ok(draft.textBody.includes('Best Regards,'));
  assert.ok(draft.textBody.includes('Team Northwind Global'));
});
