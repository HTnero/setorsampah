// Checks the built Vercel function (.vercel/output, from `npm run build:vercel`) before a
// deploy (docs/VERCEL.md): loads it the way Vercel does, against the development database,
// with Vercel's routing, and calls the paths the demo depends on. Run inside the stack:
//
//   docker compose --env-file .env -f infra/compose/docker-compose.yml run --rm tools \
//     sh -c "npm run build:vercel && node scripts/vercel-check.mjs"

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ownerUrl =
  process.env.MIGRATE_DATABASE_URL ??
  'postgres://setorsampah:setorsampah_dev@localhost:5432/setorsampah';

// What Vercel and its Neon integration provide. The development secrets stay, so the
// seeded demo accounts' passwords match; NODE_ENV=development lets the API accept them.
Object.assign(process.env, {
  VERCEL: '1',
  NODE_ENV: 'development',
  VERCEL_PROJECT_PRODUCTION_URL: 'setorsampah-check.vercel.app',
  DATABASE_URL: ownerUrl,
  APP_DB_PASSWORD: process.env.APP_DB_PASSWORD ?? 'setorsampah_app_dev',
  CRON_SECRET: 'check-cron-secret',
  LOG_LEVEL: 'warn',
});
delete process.env.APP_DATABASE_URL_READY;

const entry = path.resolve('.vercel/output/functions/api.func/index.mjs');
const { default: handler } = await import(pathToFileURL(entry).href);

// Vercel's routes (scripts/vercel-build.mjs): API paths go to the function as __path.
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const match = /^\/(v1\/.*|healthz|pesan)$/.exec(url.pathname);
  if (!match) {
    res.writeHead(404).end();
    return;
  }
  const query = new URLSearchParams(url.search);
  query.set('__path', `/${match[1]}`);
  req.url = `/api?${query}`;
  handler(req, res).catch((err) => {
    console.error(err);
    res.writeHead(500).end();
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const device = randomUUID();
const headers = {
  'content-type': 'application/json',
  'x-requested-with': 'setorsampah',
  'x-device-id': device,
};

let failed = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}  ${detail}`);
  if (!ok) failed += 1;
}

const health = await fetch(`${base}/healthz`);
const healthBody = await health.json().catch(() => ({}));
check('health: database and photos', health.status === 200, JSON.stringify(healthBody.checks));

const phone = `0899${String(Date.now()).slice(-7)}`;
// The API stores numbers in international form.
const stored = `+62${phone.slice(1)}`;
const otp = await fetch(`${base}/v1/auth/otp`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ phone }),
});
check('sign-in code requested', otp.ok, `POST /v1/auth/otp -> ${otp.status}`);

const list = await (await fetch(`${base}/v1/demo/messages`)).json().catch(() => ({}));
const message = (list.messages ?? []).find((m) => m.to === stored && m.template === 'otp');
check('code on the demo message list', Boolean(message?.params?.code), '');

const page = await fetch(`${base}/pesan`);
const pageText = await page.text();
check('demo message page', page.ok && pageText.includes(stored), `GET /pesan -> ${page.status}`);

const login = await fetch(`${base}/v1/auth/staff-login`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ email: 'operator@setorsampah.test', password: 'operator-demo-2026!' }),
});
check(
  'operator sign-in (password hashing)',
  login.status === 200,
  `POST /v1/auth/staff-login -> ${login.status}`,
);

const cronDenied = await fetch(`${base}/v1/internal/cron`);
check('cron refused without the secret', cronDenied.status === 404, `-> ${cronDenied.status}`);
const cron = await fetch(`${base}/v1/internal/cron`, {
  headers: { authorization: 'Bearer check-cron-secret' },
});
check('cron runs the background work', cron.status === 200, JSON.stringify(await cron.json()));

server.close();
if (failed > 0) {
  console.log(`${failed} check(s) failed`);
  process.exit(1);
}
console.log('vercel check passed');
process.exit(0);
