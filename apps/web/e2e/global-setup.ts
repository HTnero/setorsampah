/**
 * Runs once before the browser tests: signs everyone in and makes the data the screens
 * need, through the API. Each run makes its own depositor and collector with new phone
 * numbers, so runs don't depend on each other or on what was done by hand.
 *
 *   - a depositor with one completed pickup, money on the balance and a cash payout
 *     request, and a second pickup assigned to the collector (for the offline test);
 *   - a new collector of the demo bank sampah;
 *   - the demo operator and the demo platform admin.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  book,
  CollectorPhone,
  completePickup,
  newCollector,
  newDepositor,
  PIN,
  SEED,
  staff,
} from './support/api';

const STATE_DIR = join(dirname(fileURLToPath(import.meta.url)), '.state');

export default async function globalSetup(): Promise<void> {
  mkdirSync(STATE_DIR, { recursive: true });

  const operator = await staff('operator');
  const admin = await staff('admin');
  const collector = await newCollector(operator);
  const depositor = await newDepositor();
  const phone = new CollectorPhone(collector);

  const done = await book(depositor);
  await completePickup(depositor, operator, phone, done.id);
  const payout = await depositor.post<{ id: string }>('/v1/payouts', {
    bankSampahId: SEED.bankSampahId,
    amount: 10_000,
    method: 'cash',
    pin: PIN,
  });

  const assigned = await book(depositor);
  await operator.post('/v1/ops/pickups/assign', {
    pickupIds: [assigned.id],
    collectorId: collector.userId,
  });

  const people = { depositor, collector, operator, admin };
  for (const [name, person] of Object.entries(people)) {
    writeFileSync(join(STATE_DIR, `${name}.json`), JSON.stringify(await person.storageState()));
  }
  writeFileSync(
    join(STATE_DIR, 'world.json'),
    JSON.stringify({
      bankSampahId: SEED.bankSampahId,
      completedPickupId: done.id,
      assignedPickupId: assigned.id,
      payoutId: payout.id,
      depositorId: depositor.userId,
      collectorId: collector.userId,
    }),
  );
  for (const person of Object.values(people)) await person.api.dispose();
}
