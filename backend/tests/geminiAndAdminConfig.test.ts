import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BRAND_SETTINGS } from '../src/services/brandSettings';
import {
  decryptSecretValue,
  encryptSecretValue,
  isMaskedSecretSentinel,
  maskSecretValue,
  resolveOperationalEnvFromRows,
  testGeminiConnection,
} from '../src/services/systemSettings';
import {
  extractProductsFromNorthwindHtml,
  fetchNorthwindLiveProducts,
  generateTemplateVariationsWithReport,
  resetNorthwindProductCacheForTests,
  shouldFetchNorthwindCatalog,
  NORTHWIND_FALLBACK_CATALOG,
} from '../src/services/templateGenerator';
import { env } from '../src/config/env';

test('Gemini API key encryption, masking, DB precedence, and .env fallback work cleanly', () => {
  const masterKey = 'unit-test-master-secret-key-32-chars';
  const rawApiKey = 'AIzaSyTestGeminiKey1234567890';
  const encrypted = encryptSecretValue(rawApiKey, masterKey);

  assert.equal(encrypted.startsWith('enc:v1:'), true);
  assert.notEqual(encrypted.includes(rawApiKey), true);
  assert.equal(decryptSecretValue(encrypted, masterKey), rawApiKey);
  assert.equal(maskSecretValue(rawApiKey), '••••••••7890');
  assert.equal(isMaskedSecretSentinel('••••••••7890'), true);
  assert.equal(isMaskedSecretSentinel(rawApiKey), false);

  const baseEnv = {
    ...env,
    GEMINI_API_KEY: 'AIzaEnvFallbackKey9999',
    GEMINI_MODEL: 'gemini-3.8-flash',
  };

  // DB overrides .env and masks the returned secret metadata
  const dbResolved = resolveOperationalEnvFromRows(
    [
      { key: 'GEMINI_API_KEY', value: encrypted, encrypted: true },
      { key: 'GEMINI_MODEL', value: 'gemini-3.5-flash-lite', encrypted: false },
    ],
    baseEnv,
    masterKey
  );
  assert.equal(dbResolved.appEnv.GEMINI_API_KEY, rawApiKey);
  assert.equal(dbResolved.appEnv.GEMINI_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(dbResolved.secretMeta.geminiApiKey.configured, true);
  assert.equal(dbResolved.secretMeta.geminiApiKey.masked, '••••••••7890');
  assert.equal(dbResolved.secretMeta.geminiApiKey.source, 'database');
  assert.equal(dbResolved.sources.GEMINI_MODEL, 'database');

  // Empty DB rows fall back cleanly to .env
  const envFallback = resolveOperationalEnvFromRows([], baseEnv, masterKey);
  assert.equal(envFallback.appEnv.GEMINI_API_KEY, 'AIzaEnvFallbackKey9999');
  assert.equal(envFallback.appEnv.GEMINI_MODEL, 'gemini-3.8-flash');
  assert.equal(envFallback.secretMeta.geminiApiKey.source, 'env');
  assert.equal(envFallback.secretMeta.geminiApiKey.masked, '••••••••9999');

  // Unset everywhere -> unset source & default hydrogen model
  const unsetResolved = resolveOperationalEnvFromRows(
    [],
    { ...env, GEMINI_API_KEY: '', GEMINI_MODEL: undefined },
    masterKey
  );
  assert.equal(unsetResolved.appEnv.GEMINI_API_KEY, '');
  assert.equal(unsetResolved.appEnv.GEMINI_MODEL, 'gemini-4-hydrogen');
  assert.equal(unsetResolved.secretMeta.geminiApiKey.configured, false);
  assert.equal(unsetResolved.secretMeta.geminiApiKey.source, 'unset');
});

test('testGeminiConnection validates unsaved API key overrides and rejects empty/failing keys', async () => {
  await assert.rejects(
    () =>
      testGeminiConnection({
        geminiApiKey: '',
        geminiModel: 'gemini-4-hydrogen',
      }),
    (err: unknown) => {
      return Boolean(err && typeof err === 'object' && (err as { code?: string }).code === 'GEMINI_KEY_MISSING');
    }
  );

  const captured: Array<{ apiKey: string; model: unknown }> = [];
  const okRes = await testGeminiConnection(
    {
      geminiApiKey: 'AIzaUnsavedOverrideKey4321',
      geminiModel: 'gemini-3.8-flash',
    },
    {
      createAiClient: (apiKey) => ({
        interactions: {
          create: async (params) => {
            captured.push({ apiKey, model: params.model });
            return { output_text: 'OK' };
          },
        },
      }),
    }
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.model, 'gemini-3.8-flash');
  assert.equal(captured.length, 1);
  assert.equal(captured[0].apiKey, 'AIzaUnsavedOverrideKey4321');
  assert.equal(captured[0].model, 'gemini-3.8-flash');

  await assert.rejects(
    () =>
      testGeminiConnection(
        {
          geminiApiKey: 'AIzaBadKey',
          geminiModel: 'gemini-4-hydrogen',
        },
        {
          createAiClient: () => ({
            interactions: {
              create: async () => {
                throw new Error('403 API key invalid');
              },
            },
          }),
        }
      ),
    (err: unknown) => {
      return Boolean(
        err && typeof err === 'object' && (err as { code?: string }).code === 'GEMINI_CONNECTION_FAILED'
      );
    }
  );
});

test('fetchNorthwindLiveProducts extracts catalog entries from HTML and falls back cleanly on fetch error', async () => {
  assert.equal(
    shouldFetchNorthwindCatalog(
      'Write an email to compnies about northwind prodcuts offering , and pick products from northwind web page',
      'Northwind Global'
    ),
    true
  );

  resetNorthwindProductCacheForTests();
  const sampleHtml = `
    <html><body>
      <nav><a href="/products">All Products</a><a href="/">Home</a></nav>
      <a href="/products/welcome-kits"><h3>Employee Welcome Kits</h3></a>
      <a href="/products/insulated-drinkware"><h3>Vacuum Insulated Drinkware</h3></a>
      <a href="/products/tech-accessories"><h3>Executive Tech Bundles</h3></a>
    </body></html>
  `;
  const parsed = extractProductsFromNorthwindHtml(sampleHtml);
  assert.deepEqual(
    parsed.map((p) => p.title),
    ['Employee Welcome Kits', 'Vacuum Insulated Drinkware', 'Executive Tech Bundles']
  );

  const liveRes = await fetchNorthwindLiveProducts(async () => {
    return new Response(sampleHtml, { status: 200, headers: { 'content-type': 'text/html' } });
  });
  assert.equal(liveRes.source, 'live');
  assert.equal(liveRes.products.length, 3);

  resetNorthwindProductCacheForTests();
  const fallbackRes = await fetchNorthwindLiveProducts(async () => {
    throw new Error('Network offline');
  });
  assert.equal(fallbackRes.source, 'fallback');
  assert.equal(fallbackRes.products.length, NORTHWIND_FALLBACK_CATALOG.length);
  resetNorthwindProductCacheForTests();
});

test('Offline fallback fixes typos/meta-instructions, returns 3 distinct clean drafts, and omits forced variables when personalization is off', async () => {
  resetNorthwindProductCacheForTests();
  const report = await generateTemplateVariationsWithReport(
    {
      mode: 'prompt',
      prompt:
        'Write an email to compnies about northwind prodcuts offering , and pick products from northwind web page',
      brandName: 'Northwind Global',
      brandSettings: DEFAULT_BRAND_SETTINGS,
      includePersonalization: false,
      variationsCount: 3,
    },
    '', // missing GEMINI_API_KEY
    {
      fetchImpl: async () =>
        new Response(
          '<a href="/products/hampers"><h3>Signature Gift Hampers</h3></a><a href="/products/apparel"><h3>Custom Corporate Apparel</h3></a>',
          { status: 200 }
        ),
    }
  );

  assert.equal(report.usedFallback, true);
  assert.match(report.fallbackReason || '', /GEMINI_API_KEY/i);
  assert.equal(report.catalogSource, 'live');
  assert.equal(report.variations.length, 3);
  assert.equal(new Set(report.variations.map((v) => v.format)).size, 3);

  const combinedText = report.variations
    .map((v) => `${v.subject}\n${v.htmlBody}\n${v.textBody}`)
    .join('\n')
    .toLowerCase();

  assert.equal(combinedText.includes('compnies'), false);
  assert.equal(combinedText.includes('prodcuts'), false);
  assert.equal(combinedText.includes('pick products from northwind'), false);
  assert.equal(combinedText.includes('offering ,'), false);
  assert.equal(combinedText.includes('claim offer now'), false);
  assert.equal(combinedText.includes('{{first_name}}'), false);
  assert.equal(combinedText.includes('{{company}}'), false);
  assert.match(combinedText, /signature gift hampers/i);
  assert.match(combinedText, /custom corporate apparel/i);
  resetNorthwindProductCacheForTests();
});

test('generateTemplateVariationsWithReport retries secondary Gemini models before succeeding or surfacing fallback reason', async () => {
  resetNorthwindProductCacheForTests();
  const attempted: string[] = [];
  const retrySuccess = await generateTemplateVariationsWithReport(
    {
      mode: 'prompt',
      prompt: 'Promote Northwind corporate gifting products',
      geminiModel: 'gemini-4-hydrogen',
      brandSettings: DEFAULT_BRAND_SETTINGS,
      includePersonalization: false,
      variationsCount: 2,
    },
    'test-key-123',
    {
      createAiClient: () => ({
        interactions: {
          create: async (params) => {
            const model = String(params.model);
            attempted.push(model);
            if (model === 'gemini-4-hydrogen') {
              throw new Error('503 model overloaded');
            }
            return {
              output_text: JSON.stringify({
                variations: [
                  {
                    label: 'Catalog Visual',
                    angle: 'Product showcase cards',
                    name: 'Northwind Product Showcase',
                    format: 'colored_showcase',
                    tone: 'friendly',
                    subject: 'Explore Northwind Corporate Merchandise',
                    preheader: 'Custom-branded kits and apparel ready to dispatch.',
                    htmlBody:
                      '<!DOCTYPE html><html><body><p>Discover curated kits for your teams.</p><a href="{{unsubscribe_url}}">Unsubscribe</a></body></html>',
                  },
                ],
              }),
            };
          },
        },
      }),
    }
  );

  assert.deepEqual(attempted, ['gemini-4-hydrogen', 'gemini-3.8-flash']);
  assert.equal(retrySuccess.usedFallback, false);
  assert.equal(retrySuccess.fallbackReason, undefined);
  assert.equal(retrySuccess.variations[0].modelUsed, 'gemini-3.8-flash');
  assert.equal(retrySuccess.variations[0].generatorMode, 'gemini-ai');

  // When all 3 models fail, return 3 clean offline fallbacks with explicit reason
  const allFail = await generateTemplateVariationsWithReport(
    {
      mode: 'prompt',
      prompt: 'Showcase corporate drinkware',
      geminiModel: 'gemini-4-hydrogen',
      brandSettings: DEFAULT_BRAND_SETTINGS,
      includePersonalization: false,
      variationsCount: 3,
    },
    'test-key-123',
    {
      createAiClient: () => ({
        interactions: {
          create: async () => {
            throw new Error('API quota exhausted');
          },
        },
      }),
    }
  );

  assert.equal(allFail.usedFallback, true);
  assert.deepEqual(allFail.modelsTried, [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
  ]);
  assert.match(allFail.fallbackReason || '', /API quota exhausted/i);
  assert.equal(allFail.variations.length, 3);
});
