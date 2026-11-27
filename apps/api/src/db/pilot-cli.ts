/**
 * Command line for a new deployment (stage 7.6; docs/PILOT_CHECKLIST.md):
 *
 *   npm run pilot -w @setorsampah/api -- categories
 *   npm run pilot -w @setorsampah/api -- admin --email ops@example.id --name "Nama Admin"
 *
 * In the production stack, run it in the API image:
 *   docker compose ... run --rm api node_modules/.bin/tsx apps/api/src/db/pilot-cli.ts admin ...
 *
 * The admin's password and authenticator secret are printed once and never stored in
 * readable form; copy them straight into a password manager and an authenticator app.
 */
import { parseArgs } from 'node:util';
import { config } from '../config';
import { encryptorFromConfig } from '../lib/kms';
import { createPlatformAdmin, loadCategoryCatalogue } from './pilot';
import { createPool } from './pool';
import { withTransaction } from './tx';

const USAGE = `Usage:
  pilot categories
  pilot admin --email <email> --name <name>`;

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: 'string' }, name: { type: 'string' } },
  });
  const command = positionals[0];
  const pool = createPool();
  try {
    if (command === 'categories') {
      const added = await withTransaction(pool, (tx) => loadCategoryCatalogue(tx));
      console.log(`Waste categories added: ${added} (existing ones were left as they are).`);
    } else if (command === 'admin' && values.email && values.name) {
      const { email, name } = values;
      const encryptor = await encryptorFromConfig();
      const admin = await withTransaction(pool, (tx) =>
        createPlatformAdmin(tx, { email, name }, { pinPepper: config.pinPepper, encryptor }),
      );
      console.log(
        [
          `Platform admin created: ${admin.email}`,
          '',
          'Shown only now. Save both before closing this window:',
          `  Password:              ${admin.password}`,
          `  Authenticator secret:  ${admin.totpSecret}`,
          `  Authenticator link:    ${admin.otpauthUrl}`,
          '',
          'Sign in at /admin/masuk with the email, the password and the 6-digit code.',
        ].join('\n'),
      );
    } else {
      console.error(USAGE);
      process.exitCode = 2;
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
