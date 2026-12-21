import test from 'node:test';
import assert from 'node:assert/strict';
import { RestEmailProvider } from '../src/providers/rest.provider';

test('RestEmailProvider sends Infobip v3 FormData with Authorization: App header', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        bulkId: 'bulk-1',
        messages: [{ to: 'alice@example.com', messageId: 'ib-msg-42' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const provider = new RestEmailProvider({
      vendor: 'infobip',
      apiKey: 'key-id-secret',
      baseUrl: 'https://your-subdomain.api.infobip.com',
      notifyUrl: 'https://app.example.com/api/webhooks/email-events?secret=whsec',
      timeoutMs: 5000,
    });

    const result = await provider.send({
      from: { email: 'contact@northwind-demo.com', name: 'Northwind Global' },
      to: { email: 'alice@example.com', name: 'Alice' },
      replyTo: 'contact@northwind-demo.com',
      subject: 'Hello Alice',
      html: '<p>Hi</p>',
      text: 'Hi',
      headers: { 'List-Unsubscribe': '<https://example.com/unsub>' },
      tags: { campaignId: 'camp-1' },
    });

    assert.equal(capturedUrl, 'https://your-subdomain.api.infobip.com/email/3/send');
    const headers = capturedInit?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'App key-id-secret');

    const form = capturedInit?.body as FormData;
    assert.ok(form instanceof FormData);
    assert.equal(form.get('from'), 'Northwind Global <contact@northwind-demo.com>');
    assert.equal(form.get('to'), 'alice@example.com');
    assert.equal(form.get('replyTo'), 'contact@northwind-demo.com');
    assert.equal(form.get('subject'), 'Hello Alice');
    assert.equal(form.get('track'), 'true');
    assert.equal(form.get('trackOpens'), 'true');
    assert.equal(form.get('trackClicks'), 'true');
    assert.equal(form.get('intermediateReport'), 'true');
    assert.equal(form.get('notifyUrl'), 'https://app.example.com/api/webhooks/email-events?secret=whsec');
    assert.equal(form.get('notifyContentType'), 'application/json');
    assert.equal(form.get('callbackData'), JSON.stringify({ campaignId: 'camp-1' }));
    assert.equal(result.messageId, 'ib-msg-42');
    assert.equal(result.provider, 'infobip');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Infobip provider sends uploaded document bytes as attachment fields', async () => {
  const originalFetch = globalThis.fetch;
  let capturedForm: FormData | undefined;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    capturedForm = init?.body as FormData;
    return new Response(JSON.stringify({ messages: [{ messageId: 'file-1' }] }), { status: 200 });
  }) as typeof fetch;
  try {
    const provider = new RestEmailProvider({ vendor: 'infobip', apiKey: 'key', baseUrl: 'https://api.example', timeoutMs: 5000 });
    await provider.send({ from: { email: 'a@example.com' }, to: { email: 'b@example.com' }, subject: 'File', html: '<p>Hi</p>', text: 'Hi', attachments: [{ filename: 'letter.pdf', url: 'https://res.cloudinary.com/demo/raw/upload/letter.pdf', contentType: 'application/pdf', content: Buffer.from('pdf bytes') }] });
    const file = capturedForm?.get('attachment');
    assert.ok(file instanceof Blob);
    assert.equal((file as File).name, 'letter.pdf');
    assert.equal(await file!.text(), 'pdf bytes');
  } finally { globalThis.fetch = originalFetch; }
});

test('Brevo and Resend JSON payloads include base64 encoded attachment content', async () => {
  const originalFetch = globalThis.fetch;
  const captured: string[] = [];
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    captured.push(String(init?.body));
    return new Response(JSON.stringify({ id: 'message-1', messageId: 'message-1' }), { status: 200 });
  }) as typeof fetch;
  try {
    const common = { from: { email: 'a@example.com' }, to: { email: 'b@example.com' }, subject: 'File', html: '<p>Hi</p>', text: 'Hi', attachments: [{ filename: 'notes.txt', url: 'https://res.cloudinary.com/demo/raw/upload/notes.txt', content: Buffer.from('hello') }] };
    await new RestEmailProvider({ vendor: 'brevo', apiKey: 'key', timeoutMs: 5000 }).send(common);
    await new RestEmailProvider({ vendor: 'resend', apiKey: 'key', timeoutMs: 5000 }).send(common);
    assert.deepEqual(JSON.parse(captured[0]).attachment, [{ name: 'notes.txt', content: 'aGVsbG8=' }]);
    assert.deepEqual(JSON.parse(captured[1]).attachments, [{ filename: 'notes.txt', content: 'aGVsbG8=' }]);
  } finally { globalThis.fetch = originalFetch; }
});
