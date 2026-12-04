/**
 * Messages for the public demo (NOTIFY_PROVIDER=demo, docs/VERCEL.md). With no WhatsApp
 * or SMS accounts, the messages the app would send are stored and shown on a public page,
 * /pesan, so people trying the demo can read their sign-in codes there. Demo data only:
 * anyone who opens the page can read every message.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { MessageSender } from './messages';

/** Kept on the page; older messages are deleted as new ones arrive. */
export const DEMO_MESSAGE_LIMIT = 200;

export function demoSender(pool: Pool): MessageSender {
  return {
    async send(channel, message) {
      await pool.query(
        `INSERT INTO demo_messages (channel, recipient, template, body, params)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          channel,
          message.to,
          message.template,
          message.text,
          message.params ? JSON.stringify(message.params) : null,
        ],
      );
      await pool.query(
        `DELETE FROM demo_messages WHERE id <= (
           SELECT id FROM demo_messages ORDER BY id DESC OFFSET $1 LIMIT 1)`,
        [DEMO_MESSAGE_LIMIT],
      );
    },
  };
}

interface DemoMessageRow {
  id: string;
  channel: string;
  recipient: string;
  template: string;
  body: string;
  params: Record<string, string> | null;
  created_at: Date;
}

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Jakarta',
});

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function demoPage(rows: DemoMessageRow[]): string {
  const items = rows
    .map(
      (row) => `<tr>
        <td>${escapeHtml(dateFormat.format(row.created_at))}</td>
        <td>${escapeHtml(row.recipient)}</td>
        <td>${row.channel === 'sms' ? 'SMS' : 'WhatsApp'}</td>
        <td>${escapeHtml(row.body)}</td>
      </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Pesan demo · SetorSampah</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 16px; color: #1b1f1c; }
  .note { background: #fff4dd; border: 1px solid #e0a33a; border-radius: 8px; padding: 12px; }
  table { border-collapse: collapse; width: 100%; margin-top: 16px; }
  th, td { border-bottom: 1px solid #d6ddd7; padding: 8px; text-align: left; vertical-align: top; }
  td:last-child { white-space: pre-wrap; }
</style></head>
<body>
  <h1>Pesan demo SetorSampah</h1>
  <p class="note">Halaman ini menggantikan WhatsApp dan SMS pada versi demo: kode masuk dan
  kabar penjemputan muncul di sini. Semua orang bisa membaca halaman ini, jadi jangan
  gunakan nomor atau data asli. Diperbarui setiap 5 detik.</p>
  <table><thead><tr><th>Waktu (WIB)</th><th>Ke</th><th>Kanal</th><th>Isi</th></tr></thead>
  <tbody>${items || '<tr><td colspan="4">Belum ada pesan.</td></tr>'}</tbody></table>
</body></html>`;
}

/** GET /pesan (the page) and GET /v1/demo/messages (the same list as JSON). */
export function demoMessageRoutes(app: FastifyInstance, pool: Pool): void {
  const latest = async () =>
    (
      await pool.query<DemoMessageRow>(
        `SELECT id, channel, recipient, template, body, params, created_at
         FROM demo_messages ORDER BY id DESC LIMIT $1`,
        [DEMO_MESSAGE_LIMIT],
      )
    ).rows;

  app.get('/pesan', async (_request, reply) => {
    return reply
      .header('cache-control', 'no-store')
      .header('x-robots-tag', 'noindex')
      .type('text/html; charset=utf-8')
      .send(demoPage(await latest()));
  });

  app.get('/v1/demo/messages', async (_request, reply) => {
    const rows = await latest();
    return reply.header('cache-control', 'no-store').send({
      messages: rows.map((row) => ({
        id: Number(row.id),
        channel: row.channel,
        to: row.recipient,
        template: row.template,
        text: row.body,
        params: row.params ?? undefined,
        receivedAt: row.created_at.toISOString(),
      })),
    });
  });
}
