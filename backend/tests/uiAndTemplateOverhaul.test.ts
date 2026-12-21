import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { signAuthToken } from '../src/middleware/auth';
import {
  buildPaginationButtons,
  paginateArray,
} from '../../frontend/src/lib/pagination';
import {
  assertNoUnresolvedPlaceholders,
  extractTemplateVariables,
  renderTemplate,
} from '../src/services/templateRenderer';
import {
  generateTemplateDraft,
  sanitizeGeneratedEmailHtml,
} from '../src/services/templateGenerator';

test('PaginationFooter helpers paginate 10 items per page by default, clamp pages, and build buttons', () => {
  const rows = Array.from({ length: 24 }, (_, idx) => ({ id: idx + 1 }));

  const page1 = paginateArray(rows, 1, 10);
  assert.equal(page1.items.length, 10);
  assert.equal(page1.totalItems, 24);
  assert.equal(page1.totalPages, 3);
  assert.equal(page1.currentPage, 1);

  const page3 = paginateArray(rows, 99, 10); // Clamped to page 3
  assert.equal(page3.items.length, 4);
  assert.equal(page3.currentPage, 3);

  assert.deepEqual(buildPaginationButtons(1, 3), [1, 2, 3]);
  assert.ok(buildPaginationButtons(5, 12).includes('ellipsis'));
});

test('Zero-variable and partial-variable templates validate, extract, and render with no errors', () => {
  const tpl = {
    name: 'Plain Announcement',
    subject: 'Holiday Hours Update',
    htmlBody: '<p>Hello,</p><p>Our support desk reopens Monday at 9 AM.</p>',
    textBody: 'Hello, Our support desk reopens Monday at 9 AM.',
  };

  const vars = extractTemplateVariables(tpl.subject, tpl.htmlBody, tpl.textBody);
  assert.deepEqual(vars, []);
  assert.doesNotThrow(() => assertNoUnresolvedPlaceholders(tpl));

  const rendered = renderTemplate(tpl, {
    email: 'customer@example.com',
    unsubscribe_url: 'https://northwind.local/u/1',
  });
  assert.equal(rendered.subject, 'Holiday Hours Update');
  assert.ok(rendered.html.includes('Holiday Hours Update') || rendered.html.includes('Monday at 9 AM'));
});

test('sanitizeGeneratedEmailHtml and generateTemplateDraft omit all template variables when includePersonalization=false', () => {
  const sanitized = sanitizeGeneratedEmailHtml(
    '<p>Hi {{first_name}} {{last_name}}, welcome {{name}} from {{company}} ({{company_name}})!</p>',
    {
      brandName: 'Northwind Global',
      accentColor: '#B84D0D',
      includePersonalization: false,
    },
  );
  assert.equal(extractTemplateVariables(sanitized).length, 0);

  const draft = generateTemplateDraft({
    prompt: 'Share Q4 catalog update with enterprise buyers',
    includePersonalization: false,
  });
  assert.deepEqual(draft.variables, []);
});

test('GET /api/analyze/logs supports server pagination limit=10 and returns total count', async () => {
  const origFindMany = prisma.sendLog.findMany;
  const origCount = prisma.sendLog.count;
  let capturedTake = 0;

  (prisma.sendLog.findMany as unknown) = async (args: { take?: number }) => {
    capturedTake = args.take ?? 0;
    return [
      {
        id: 'log-1',
        campaignId: 'camp-1',
        recipientEmail: 'a@example.com',
        status: 'SENT',
        provider: 'smtp',
        providerMessageId: null,
        attempts: 1,
        lastError: null,
        sandboxRerouted: true,
        sandboxTarget: 'sandbox@example.com',
        sentAt: new Date(),
        updatedAt: new Date(),
        campaign: { id: 'camp-1', name: 'Test' },
      },
    ];
  };
  (prisma.sendLog.count as unknown) = async () => 27;

  const token = signAuthToken({
    id: 'user-1',
    email: 'admin@example.com',
    name: 'Admin',
    role: 'ADMIN',
  });

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/analyze/logs?page=2&limit=10`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { sendLogs: unknown[]; total: number; hasMore: boolean };
    assert.equal(capturedTake, 11); // limit 10 + 1 lookahead
    assert.equal(body.total, 27);
    assert.equal(body.sendLogs.length, 1);
  } finally {
    prisma.sendLog.findMany = origFindMany;
    prisma.sendLog.count = origCount;
    server.closeAllConnections?.();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});
