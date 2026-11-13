// Mock WhatsApp and SMS provider for development (no dependencies).
//
//   POST /whatsapp/messages  { "to": "0812...", "template": "otp", "text": "...", "params": {} }
//   POST /sms/messages       { "to": "0812...", "text": "..." }
//   GET  /api/messages       every message received, newest first (JSON)
//   DELETE /api/messages     clears the list
//   GET  /                   the same list as a web page, refreshed every 5 seconds
//   GET  /healthz            health check
//
// Messages are kept in memory only and vanish when the container restarts.

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 8025);
const MAX_MESSAGES = 500;
const MAX_BODY_BYTES = 64 * 1024;
const messages = [];

function log(level, msg, fields = {}) {
  process.stdout.write(
    `${JSON.stringify({ level, time: new Date().toISOString(), service: 'notify-sink', msg, ...fields })}\n`,
  );
}

function maskPhone(phone) {
  const digits = String(phone ?? '');
  return digits.length <= 6 ? '***' : `${digits.slice(0, 4)}****${digits.slice(-3)}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function page() {
  const rows = messages
    .map(
      (m) => `<tr>
        <td>${escapeHtml(m.receivedAt)}</td>
        <td>${escapeHtml(m.channel)}</td>
        <td>${escapeHtml(m.to)}</td>
        <td>${escapeHtml(m.template ?? '')}</td>
        <td><pre>${escapeHtml(m.text ?? JSON.stringify(m.params ?? {}))}</pre></td>
      </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pesan terkirim (mock)</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; color: #1b1f1c; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid #d6ddd7; padding: 8px; text-align: left; vertical-align: top; }
  pre { margin: 0; white-space: pre-wrap; font-family: inherit; }
</style></head>
<body>
  <h1>Pesan terkirim (mock WhatsApp dan SMS)</h1>
  <p>${messages.length} pesan. Halaman ini diperbarui setiap 5 detik. Hanya untuk pengembangan.</p>
  <table><thead><tr><th>Waktu</th><th>Kanal</th><th>Ke</th><th>Template</th><th>Isi</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="5">Belum ada pesan.</td></tr>'}</tbody></table>
</body></html>`;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/healthz') {
      return send(res, 200, { status: 'ok', messages: messages.length });
    }
    if (req.method === 'GET' && url.pathname === '/api/messages') {
      return send(res, 200, { messages });
    }
    if (req.method === 'DELETE' && url.pathname === '/api/messages') {
      messages.length = 0;
      return send(res, 204, '');
    }
    if (req.method === 'GET' && url.pathname === '/') {
      return send(res, 200, page(), 'text/html; charset=utf-8');
    }
    const match = /^\/(whatsapp|sms)\/messages$/.exec(url.pathname);
    if (req.method === 'POST' && match) {
      const body = await readJson(req);
      if (typeof body.to !== 'string' || body.to.length === 0) {
        return send(res, 400, { error: { code: 'MISSING_TO', message: '"to" is required' } });
      }
      const message = {
        id: randomUUID(),
        channel: match[1],
        to: body.to,
        template: typeof body.template === 'string' ? body.template : undefined,
        text: typeof body.text === 'string' ? body.text : undefined,
        params: typeof body.params === 'object' && body.params !== null ? body.params : undefined,
        receivedAt: new Date().toISOString(),
      };
      messages.unshift(message);
      messages.length = Math.min(messages.length, MAX_MESSAGES);
      log('info', 'message received', {
        id: message.id,
        channel: message.channel,
        to: maskPhone(message.to),
        template: message.template,
      });
      return send(res, 202, { id: message.id, status: 'accepted' });
    }
    return send(res, 404, { error: { code: 'NOT_FOUND' } });
  } catch (err) {
    log('warn', 'request failed', { error: err instanceof Error ? err.message : String(err) });
    return send(res, 400, { error: { code: 'BAD_REQUEST' } });
  }
});

server.listen(PORT, '0.0.0.0', () => log('info', 'notify-sink listening', { port: PORT }));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
