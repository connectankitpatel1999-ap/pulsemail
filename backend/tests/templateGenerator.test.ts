import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FREE_TIER_GEMINI_MODEL,
  extractStyleDirectives,
  FREE_TIER_GEMINI_MODELS,
  generateTemplateDraft,
  generateTemplateVariationsSmart,
  inferCategoryFromPrompt,
  inferToneFromPrompt,
  resolveGeminiModel,
  resolveVisualTheme,
  sanitizeGeneratedEmailHtml,
} from '../src/services/templateGenerator';
import { DEFAULT_BRAND_SETTINGS } from '../src/services/brandSettings';

test('Scenario 1: Cold B2B outreach uses prompt topic, audience, walkthrough CTA, and no generic filler', () => {
  const prompt =
    'Cold outreach to HR directors at mid-size tech companies pitching our automated payroll compliance tool. Offer a 15-minute walkthrough and mention zero penalty risk.';
  const draft = generateTemplateDraft({
    mode: 'prompt',
    prompt,
    brandName: 'Northwind Global',
  });

  assert.equal(draft.detectedCategory, 'outreach_pitch');
  assert.match(draft.subject, /payroll compliance/i);
  assert.match(draft.htmlBody, /HR directors at mid-size tech companies/i);
  assert.match(draft.htmlBody, /Book a 15-Minute Walkthrough/i);
  assert.match(draft.htmlBody, /Zero penalty risk/i);
  assert.equal(draft.htmlBody.includes('Faster setup with zero manual configuration'), false);
  assert.equal(draft.variables.includes('FIRST_NAME'), false);
});

test('Scenario 2: Trial expiry urgent offer extracts 48 hours, 25% off, and promo code SAVE25', () => {
  const prompt =
    'Remind trial users that their 14-day Pro trial expires in 48 hours and they will lose automated sync unless they upgrade. Give 25% off with code SAVE25.';
  assert.equal(inferCategoryFromPrompt(prompt), 'promotional_offer');
  assert.equal(inferToneFromPrompt(prompt, 'promotional_offer'), 'urgent');

  const draft = generateTemplateDraft({
    mode: 'prompt',
    prompt,
    brandName: 'Northwind Global',
  });

  assert.match(draft.subject, /25% OFF/i);
  assert.match(draft.subject, /SAVE25/);
  assert.equal(draft.subject.toLowerCase().includes('their '), false);
  assert.match(draft.htmlBody, /Upgrade with Code SAVE25/);
  assert.match(draft.htmlBody, /in 48 hours/i);
  assert.match(draft.htmlBody, /Promo Code:<\/strong> SAVE25/);
  assert.match(draft.textBody, /SAVE25/);
});

test('Scenario 3: Event/webinar invite extracts schedule, topic, and registration URL', () => {
  const prompt =
    'Invite data analysts to our live webinar on Thursday at 4 PM IST covering SQL automation and dashboard KPIs. https://northwind-demo.com/webinar';
  const draft = generateTemplateDraft({
    mode: 'prompt',
    prompt,
    brandName: 'Northwind Global',
  });

  assert.equal(draft.detectedCategory, 'event_webinar');
  assert.match(draft.subject, /Thursday at 4 PM IST/i);
  assert.match(draft.htmlBody, /https:\/\/northwind-demo\.com\/webinar/);
  assert.match(draft.htmlBody, /Reserve Your Spot/);
  assert.match(draft.htmlBody, /SQL automation/);
});

test('Scenario 4: Operational maintenance notice uses professional tone and omits sales CTA button', () => {
  const prompt =
    'Notify all customers about scheduled server maintenance on Sunday Dec 14 from 2 AM to 4 AM UTC. Expect 15 minutes of downtime and no data loss.';
  const draft = generateTemplateDraft({
    mode: 'prompt',
    prompt,
    brandName: 'Northwind Global',
  });

  assert.equal(draft.detectedCategory, 'operational_notice');
  assert.equal(draft.tone, 'professional');
  assert.equal(draft.extracted?.audience, undefined);
  assert.match(draft.subject, /^Scheduled server maintenance: on Sunday Dec 14 from 2 AM to 4 AM UTC$/i);
  assert.match(draft.htmlBody, /15 minutes of downtime/i);
  assert.match(draft.htmlBody, /No data loss/i);
  assert.equal(draft.htmlBody.includes('Explore What’s New'), false);
  assert.equal(draft.htmlBody.includes('https://example.com'), false);
});

test('Scenario 5: Numbered newsletter prompt extracts all 3 points into bullet list', () => {
  const prompt =
    'Monthly product newsletter for SaaS founders: 1) New CSV auto-mapping 2) Faster webhook retries 3) Case study with Acme Labs.';
  const draft = generateTemplateDraft({
    mode: 'prompt',
    prompt,
    brandName: 'Northwind Global',
  });

  assert.equal(draft.detectedCategory, 'newsletter');
  assert.equal(draft.htmlBody.includes('1) New CSV'), false);
  assert.match(draft.htmlBody, /<li[^>]*>New CSV auto-mapping<\/li>/);
  assert.match(draft.htmlBody, /<li[^>]*>Faster webhook retries<\/li>/);
  assert.match(draft.htmlBody, /<li[^>]*>Case study with Acme Labs<\/li>/);
});

test('Scenario 6: Short minimalist prompt produces clean thank-you note without fake bullets', () => {
  const draft = generateTemplateDraft({
    mode: 'prompt',
    prompt: 'thank you email after demo call',
    brandName: 'Northwind Global',
  });

  assert.equal(draft.detectedCategory, 'thank_you');
  assert.match(draft.subject, /Thank you/i);
  assert.equal(draft.htmlBody.includes('<ul>'), false);
  assert.match(draft.htmlBody, /\{\{unsubscribe_url\}\}/);
});

test('Scenario 7: Write an Marketing Email to HR for Christmas Corporate Team Gifting never echoes command', () => {
  const draft = generateTemplateDraft({
    mode: 'prompt',
    prompt: 'Write an Marketing Email to HR for Christmas Corporate Team Gifting',
    brandName: 'Northwind Global',
  });

  assert.equal(draft.detectedCategory, 'outreach_pitch');
  assert.equal(draft.extracted?.audience, 'HR');
  assert.equal(draft.extracted?.topic, 'Christmas Corporate Team Gifting');
  assert.equal(draft.subject.toLowerCase().includes('write an'), false);
  assert.equal(draft.htmlBody.toLowerCase().includes('write an marketing email'), false);
  assert.match(draft.htmlBody, /Christmas Corporate Team Gifting/);
  assert.match(draft.htmlBody, /Explore Gifting Options/);
});

test('Edge case: Wizard mode escapes HTML and rejects javascript: URLs', () => {
  const draft = generateTemplateDraft({
    mode: 'wizard',
    category: 'welcome_onboarding',
    tone: 'friendly',
    brandName: 'Acme <script>',
    accentColor: '#4338ca',
    headline: 'Welcome aboard <b>Team</b>',
    bodyText: 'Glad to have you here.',
    bulletPoints: ['Step 1', 'Step 2'],
    ctaLabel: 'Start',
    ctaUrl: 'javascript:alert(1)',
    includePersonalization: true,
  });

  assert.equal(draft.htmlBody.includes('<script>'), false);
  assert.equal(draft.htmlBody.includes('javascript:alert'), false);
  assert.match(draft.htmlBody, /https:\/\/example\.com/);
  assert.match(draft.htmlBody, /#4338ca/);
  assert.match(draft.htmlBody, /Step 1/);
  assert.match(draft.textBody, /Step 2/);
});

test('Multi-format support renders distinct structural HTML layouts per requested format', () => {
  const formats = [
    'announcement',
    'newsletter',
    'plain_letter',
    'promo_card',
    'event_invite',
    'minimal',
  ] as const;

  const htmlOutputs = formats.map((format) => {
    const draft = generateTemplateDraft({
      mode: 'prompt',
      format,
      prompt: 'Announce Q1 analytics release with 20% off using code Q1SAVE',
      brandName: 'Northwind Global',
    });
    assert.equal(draft.format, format);
    assert.match(draft.htmlBody, /\{\{unsubscribe_url\}\}/);
    return draft.htmlBody;
  });

  // Verify every format yields a distinct HTML structure
  assert.equal(new Set(htmlOutputs).size, formats.length);
  assert.match(htmlOutputs[1], /Newsletter Digest/);
  assert.match(htmlOutputs[3], /Special/);
  assert.match(htmlOutputs[4], /Event Invitation/);
});

test('extractStyleDirectives separates colored-theme and web-format instructions from copy', () => {
  const prompt =
    "Create an email for subject Choose an existing template, auto-generate with Gemini AI, or upload an HTML file.\nwhole email should made on coloured image on Northwind's Theme\nPick format from web";
  const directives = extractStyleDirectives(prompt);

  assert.equal(directives.wantsColoredCanvas, true);
  assert.equal(directives.wantsWebFormat, true);
  assert.equal(directives.cleanedTopicPrompt.toLowerCase().includes('pick format from web'), false);
  assert.equal(directives.cleanedTopicPrompt.toLowerCase().includes('coloured image'), false);
  assert.match(directives.cleanedTopicPrompt, /Choose an existing template/i);
  assert.equal(resolveVisualTheme(undefined, prompt, 'Northwind Global'), 'northwind_full_color');
});

test('sanitizeGeneratedEmailHtml strips XSS/invented images and enforces unsubscribe footer', () => {
  const dirty =
    '<div onclick="alert(1)"><script>bad()</script><p>Hello {{first_name}}</p><img src="https://fake.example/img.png"><a href="javascript:evil()">Click</a></div>';
  const clean = sanitizeGeneratedEmailHtml(dirty, {
    brandName: 'Northwind Global',
    accentColor: '#B84D0D',
    includePersonalization: true,
  });

  assert.equal(clean.includes('<script>'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.equal(clean.includes('<img'), false);
  assert.match(clean, /\{\{unsubscribe_url\}\}/);
  assert.match(clean, /Northwind Global/);
});

test('sanitizeGeneratedEmailHtml strips SVG XSS via sanitize-html and avoids duplicate footer on {$unsubscribe}', () => {
  const dirty =
    '<svg onload="alert(1)"><circle r="10"/></svg><p>Hello {$unsubscribe}</p>';
  const clean = sanitizeGeneratedEmailHtml(dirty, {
    brandName: 'Northwind Global',
    accentColor: '#B84D0D',
    includePersonalization: true,
  });

  assert.equal(clean.includes('<svg'), false);
  assert.equal(clean.includes('onload'), false);
  assert.equal(clean.includes('Unsubscribe in one click'), false);
  assert.match(clean, /\{\$unsubscribe\}/);
});

test('resolveGeminiModel picks a single free-tier model by default and respects overrides', () => {
  assert.equal(resolveGeminiModel(undefined, ''), DEFAULT_FREE_TIER_GEMINI_MODEL);
  assert.ok(FREE_TIER_GEMINI_MODELS.includes('gemini-4-hydrogen'));
  assert.ok(FREE_TIER_GEMINI_MODELS.includes('gemini-3.8-flash'));
  assert.ok(FREE_TIER_GEMINI_MODELS.includes('gemini-3.5-flash-lite'));
  assert.equal(resolveGeminiModel('gemini-3.8-flash', 'gemini-4-hydrogen'), 'gemini-3.8-flash');
  assert.equal(resolveGeminiModel(undefined, 'gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
});

test('generateTemplateVariationsSmart calls interactions.create once with selected free-tier model, strips JSON fences, validates tone, and includes preheader vars', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const variations = await generateTemplateVariationsSmart(
    {
      mode: 'prompt',
      prompt: 'Promote Diwali corporate gift hampers for HR leaders in Hinglish',
      geminiModel: 'gemini-3.8-flash',
      variationsCount: 2,
      brandSettings: DEFAULT_BRAND_SETTINGS,
      headline: 'Diwali Gifting Made Effortless',
      ctaLabel: 'Browse Gift Catalog',
    },
    'test-gemini-key',
    {
      createAiClient: () => ({
        interactions: {
          async create(params) {
            calls.push(params);
            return {
              output_text: [
                '```json',
                JSON.stringify({
                  variations: [
                    {
                      label: 'Northwind Showcase',
                      angle: 'Bold festive table card',
                      name: 'Diwali Corporate Showcase',
                      format: 'colored_showcase',
                      tone: 'festive',
                      subject: 'Diwali Hampers Ready for {{team_name}}',
                      preheader: 'Special {{festival_tier}} catalog for {{hr_lead}}',
                      htmlBody:
                        '<!DOCTYPE html><html><body><table role="presentation"><tr><td><h1>Namaste {{first_name}}</h1><p>Explore custom hampers now.</p><a href="{{unsubscribe_url}}">Unsubscribe</a></td></tr></table><svg onload="alert(1)"></svg></body></html>',
                    },
                    {
                      label: 'Direct Founder Note',
                      angle: 'Concise 1-on-1 B2B note',
                      name: 'Direct Diwali Note',
                      format: 'human_letter',
                      tone: 'invalid-tone-value',
                      subject: 'Quick gifting idea for {{company}}',
                      preheader: 'Zero-hassle doorstep delivery across 12,000+ PIN codes',
                      htmlBody:
                        '<!DOCTYPE html><html><body><p>Hi {{first_name}}, want our 1-day gifting shortlist?</p><a href="{{unsubscribe_url}}">Opt out</a></body></html>',
                    },
                  ],
                }),
                '```',
              ].join('\n'),
            };
          },
        },
      }),
    }
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'gemini-3.8-flash');
  assert.match(String(calls[0].system_instruction), /language/i);
  assert.match(String(calls[0].input), /Diwali Gifting Made Effortless/);
  assert.match(String(calls[0].input), /Return exactly 2 DISTINCT variations/);
  assert.equal(variations.length, 2);
  assert.equal(variations[0].generatorMode, 'gemini-ai');
  assert.equal(variations[0].modelUsed, 'gemini-3.8-flash');
  assert.equal(variations[0].tone, 'festive');
  assert.equal(variations[1].tone, inferToneFromPrompt('Promote Diwali corporate gift hampers', 'outreach_pitch'));
  assert.equal(variations[0].htmlBody.includes('<svg'), false);
  assert.ok(variations[0].variables.includes('hr_lead'));
  assert.ok(variations[0].variables.includes('festival_tier'));
  assert.ok(variations[0].variables.includes('team_name'));
  assert.notEqual(variations[0].htmlBody, variations[1].htmlBody);
});
