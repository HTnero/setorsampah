// Vercel build (docs/VERCEL.md), written in Vercel's Build Output API format
// (.vercel/output): the PWA as static files, the API as one Node.js function, the routes
// between them and a daily cron request. On Vercel it first applies the migrations and
// loads the demo data into the connected Neon database.
//
//   npm run build:vercel     (outside Vercel it only builds; no database is touched)

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const env = process.env;
const out = '.vercel/output';
const fn = `${out}/functions/api.func`;
const tsx = ['node_modules/tsx/dist/cli.mjs'];

function run(command, args, extraEnv = {}) {
  execFileSync(command, args, { stdio: 'inherit', env: { ...env, ...extraEnv } });
}

// 1. The database: migrations as the owner, then the demo data (on Vercel only).
if (env.VERCEL) {
  const owner = env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING || env.DATABASE_URL;
  if (!owner) {
    throw new Error('No database connected: add a Neon database to the project (docs/VERCEL.md).');
  }
  if (!env.APP_DB_PASSWORD) {
    throw new Error(
      'APP_DB_PASSWORD is not set: add the settings from .env.vercel (docs/VERCEL.md).',
    );
  }
  console.log('==> migrations');
  run(process.execPath, [...tsx, 'apps/api/src/db/migrate.ts'], { MIGRATE_DATABASE_URL: owner });
  if (env.SEED_DEMO !== 'false') {
    console.log('==> demo data');
    run(process.execPath, [...tsx, 'apps/api/src/db/seed-cli.ts'], { DATABASE_URL: owner });
  }
}

// 2. The PWA.
console.log('==> web');
run('npm', ['run', 'build', '-w', '@setorsampah/web']);
rmSync(out, { recursive: true, force: true });
cpSync('apps/web/build', `${out}/static`, { recursive: true });

// 3. The API, bundled into one file. The password hashing library is native code, so it
// is copied next to the bundle instead.
console.log('==> api');
const { build } = await import('esbuild');
await build({
  entryPoints: ['apps/api/src/serverless.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['@node-rs/argon2', 'pg-native', 'pino-pretty'],
  // Bundled CommonJS packages expect require, __filename and __dirname.
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "import { dirname as __pathDirname } from 'node:path';",
      'const require = __createRequire(import.meta.url);',
      'const __filename = __fileURLToPath(import.meta.url);',
      'const __dirname = __pathDirname(__filename);',
    ].join('\n'),
  },
  legalComments: 'none',
  logLevel: 'info',
});
const nodeRs = 'node_modules/@node-rs';
const argon2 = existsSync(nodeRs)
  ? readdirSync(nodeRs).filter((name) => name === 'argon2' || name.startsWith('argon2-'))
  : [];
if (!argon2.includes('argon2')) throw new Error('node_modules/@node-rs/argon2 is missing.');
mkdirSync(`${fn}/node_modules/@node-rs`, { recursive: true });
for (const name of argon2) {
  cpSync(`${nodeRs}/${name}`, `${fn}/node_modules/@node-rs/${name}`, {
    recursive: true,
    dereference: true,
  });
}
writeFileSync(
  `${fn}/.vc-config.json`,
  `${JSON.stringify(
    {
      runtime: 'nodejs22.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      maxDuration: 30,
      // Next to the database (Neon, Singapore).
      regions: [env.VERCEL_FUNCTION_REGION || 'sin1'],
    },
    null,
    2,
  )}\n`,
);

// 4. Routes: the API's paths go to the function with the original path as __path
// (apps/api/src/lib/vercel-env.ts); every other path is a file or the app shell.
const securityHeaders = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()',
};
const config = {
  version: 3,
  routes: [
    { src: '/(.*)', headers: securityHeaders, continue: true },
    {
      src: '/_app/immutable/(.*)',
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
      continue: true,
    },
    {
      src: '/(|index\\.html|service-worker\\.js|manifest\\.webmanifest)',
      headers: { 'Cache-Control': 'no-cache' },
      continue: true,
    },
    { src: '/(v1/.*|healthz|pesan)', dest: '/api?__path=/$1' },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ],
  // Background work on quiet days (apps/api/src/jobs/tick.ts). The free plan allows one
  // run a day; 17:00 UTC is midnight in Jakarta.
  crons: [{ path: '/v1/internal/cron', schedule: '0 17 * * *' }],
};
writeFileSync(`${out}/config.json`, `${JSON.stringify(config, null, 2)}\n`);
console.log(`==> ${out} ready`);
