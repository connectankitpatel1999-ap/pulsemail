import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMimeMessage } from '../src/providers/ses.provider';

test('SES raw MIME payload contains attachment filename, content type, and base64 bytes', () => {
  const mime = buildMimeMessage({
    from: { email: 'sender@example.com', name: 'PulseMail' }, to: { email: 'recipient@example.com' },
    subject: 'Your file', html: '<p>Attached</p>', text: 'Attached',
    attachments: [{ filename: 'report.pdf', url: 'https://res.cloudinary.com/demo/raw/upload/report.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.7') }],
  });
  assert.match(mime, /Content-Disposition: attachment; filename="report\.pdf"/);
  assert.match(mime, /Content-Type: application\/pdf/);
  assert.match(mime, /JVBERi0xLjc=/);
});
