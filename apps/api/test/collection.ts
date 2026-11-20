/** Assigning, collecting and confirming pickups in the phase 4 tests. */
import { randomUUID } from 'node:crypto';
import { q } from '../src/db/tx';
import type { Client, Response, TestApp } from './app';
import {
  book,
  collectorOf,
  depositorAt,
  operatorOf,
  setupBank,
  windowAt,
  type TestBank,
} from './booking';

export const TOMORROW = '2026-11-21';
export const MINUTE = 60_000;

/** A collector's phone: its sequence numbers go up with every action (DESIGN 6.1). */
export class Phone {
  private seq = 0;
  constructor(
    readonly client: Client,
    readonly userId: string,
  ) {}

  action(
    type: string,
    pickupId: string,
    payload: Record<string, unknown> = {},
    options: { actionId?: string; clientTime?: Date; seq?: number } = {},
  ) {
    this.seq += 1;
    return {
      actionId: options.actionId ?? randomUUID(),
      seq: options.seq ?? this.seq,
      type,
      pickupId,
      clientTime: (options.clientTime ?? new Date()).toISOString(),
      location: { lat: -6.168, lng: 106.792 },
      payload,
    };
  }

  sync(actions: unknown[]): Promise<Response> {
    return this.client.post('/v1/sync', { actions });
  }

  /** Sends one action and returns its result. */
  async send(
    t: TestApp,
    type: string,
    pickupId: string,
    payload: Record<string, unknown> = {},
    options: { actionId?: string; clientTime?: Date } = {},
  ) {
    const res = await this.sync([
      this.action(type, pickupId, payload, {
        clientTime: options.clientTime ?? t.now(),
        ...options,
      }),
    ]);
    if (res.status !== 200) throw new Error(`sync failed: ${JSON.stringify(res.body)}`);
    return res.body.results[0];
  }
}

export interface Scene {
  bank: TestBank;
  depositor: Client;
  operator: Client;
  phone: Phone;
  pickupId: string;
}

/** A bank sampah, a depositor with a booking for tomorrow 08:00, an operator and a collector. */
export async function scene(t: TestApp, suffix = '1'): Promise<Scene> {
  const bank = await setupBank(t);
  const depositor = await depositorAt(t, `08120005${suffix.padStart(4, '0')}`);
  const operator = await operatorOf(t, bank.id, `08120006${suffix.padStart(4, '0')}`);
  const collector = await collectorOf(t, bank.id, `08120007${suffix.padStart(4, '0')}`);
  const created = await book(depositor, bank, await windowAt(t, bank.id, TOMORROW, '08:00'));
  if (created.status !== 201) throw new Error(`booking failed: ${JSON.stringify(created.body)}`);
  return {
    bank,
    depositor,
    operator,
    phone: new Phone(collector.client, collector.userId),
    pickupId: created.body.id,
  };
}

export async function assign(
  s: Scene,
  pickupIds: string[] = [s.pickupId],
  collectorId = s.phone.userId,
) {
  return s.operator.post('/v1/ops/pickups/assign', { pickupIds, collectorId });
}

/** Assigned, started and arrived. */
export async function arrive(t: TestApp, s: Scene): Promise<void> {
  await assign(s);
  for (const type of ['start', 'arrived']) {
    const result = await s.phone.send(t, type, s.pickupId);
    if (result.status !== 'applied') throw new Error(`${type}: ${JSON.stringify(result)}`);
  }
}

/** 2,5 kg of PET and 1,3 kg of cardboard with a scale photo (PRD 8.4). */
export function weighing(s: Scene, extra: Record<string, unknown> = {}) {
  return {
    items: [
      { categoryId: s.bank.categories.pet, actualHg: 25, pricePerKg: 3000 },
      { categoryId: s.bank.categories.kardus, actualHg: 13, pricePerKg: 1250 },
    ],
    photoClientIds: [randomUUID()],
    ...extra,
  };
}

/** Arrived and weighed: Awaiting confirmation. */
export async function weighed(t: TestApp, s: Scene, payload = weighing(s)) {
  await arrive(t, s);
  const result = await s.phone.send(t, 'submit_weighing', s.pickupId, payload);
  if (result.status !== 'applied') throw new Error(`weighing: ${JSON.stringify(result)}`);
  return result;
}

export async function codeOf(s: Scene): Promise<string> {
  const res = await s.depositor.get(`/v1/pickups/${s.pickupId}`);
  return res.body.code as string;
}

export async function wrongCode(s: Scene): Promise<string> {
  const code = await codeOf(s);
  return code === '0000' ? '1111' : '0000';
}

/** The depositor's balance with the bank sampah, or 0 without an account. */
export async function balanceOf(t: TestApp, s: Scene): Promise<number> {
  const { rows } = await q<{ available: number }>(
    t.services.pool,
    `SELECT a.available FROM ledger_accounts a
     JOIN pickups p ON p.depositor_id = a.depositor_id AND p.bank_sampah_id = a.bank_sampah_id
     WHERE p.id = $1`,
    [s.pickupId],
  );
  return rows[0]?.available ?? 0;
}

export async function statusOf(t: TestApp, pickupId: string): Promise<string> {
  const { rows } = await q<{ status: string }>(
    t.services.pool,
    'SELECT status FROM pickups WHERE id = $1',
    [pickupId],
  );
  return rows[0]?.status ?? 'missing';
}

export async function alertsOf(t: TestApp, pickupId: string): Promise<string[]> {
  const { rows } = await q<{ kind: string }>(
    t.services.pool,
    'SELECT kind FROM ops_alerts WHERE pickup_id = $1 ORDER BY created_at',
    [pickupId],
  );
  return rows.map((row) => row.kind);
}
