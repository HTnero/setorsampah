/**
 * The collector's offline queue (DESIGN 6.1, COLL-5, COLL-6). Every action is saved on
 * the phone first and shown at once, then sent to POST /v1/sync in order. An action
 * leaves the queue only when the server has answered it.
 */
import { api, ApiError, deviceId, uuid4 } from '$lib/api';
import { estimate } from '$lib/booking';
import { errorText } from '$lib/errors';
import { t } from '$lib/i18n';
import { uploadPhoto } from '$lib/photo';
import * as db from './db';

export type CollectorStatus =
  | 'assigned'
  | 'en_route'
  | 'arrived'
  | 'awaiting_confirmation'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'expired';

export interface CollectorItem {
  categoryId: string;
  name: string;
  estimatedHg: number | null;
  actualHg: number | null;
  pricePerKg: number | null;
  subtotal: number | null;
}

export interface CollectorPickup {
  id: string;
  status: CollectorStatus;
  version: number;
  attempt: number;
  window: { startAt: string; endAt: string };
  address: { text: string; landmark: string | null; lat: number; lng: number };
  items: CollectorItem[];
  note: string | null;
  fee: number;
  gross: number | null;
  net: number | null;
  arrivedAt: string | null;
  codeLocked: boolean;
  codeAttemptsLeft: number;
  bookingPhotos: string[];
  depositorFirstName: string;
  depositorPhone: string | null;
  /** Only on this phone: a code entered offline, not yet checked (D-17). */
  awaitingVerification?: boolean;
}

export interface CatalogEntry {
  id: string;
  name: string;
  prices: Array<{ pricePerKg: number; effectiveFrom: string }>;
}

export type ActionType = 'start' | 'arrived' | 'submit_weighing' | 'enter_code' | 'fail';

interface QueuedAction {
  seq: number;
  actionId: string;
  type: ActionType;
  pickupId: string;
  clientTime: string;
  location: { lat: number; lng: number } | null;
  payload: Record<string, unknown>;
}

interface StoredPhoto {
  clientId: string;
  pickupId: string;
  blob: Blob;
}

interface SyncResult {
  actionId: string;
  status: string;
  reason?: string;
  messageKey?: string;
  details?: Record<string, unknown>;
  pickup?: CollectorPickup | null;
}

export const collector = $state({
  loaded: false,
  online: true,
  syncing: false,
  pending: 0,
  photosPending: 0,
  savedAt: null as string | null,
  pickups: [] as CollectorPickup[],
  catalog: [] as CatalogEntry[],
  /** The latest message for each pickup, shown on its screen. */
  notices: {} as Record<string, string>,
  /** Pickups the collector must return the waste for (OPS-5, WEIGH-9). */
  returnWaste: [] as Array<{ id: string; address: string }>,
});

const BATCH = 50;

async function save(): Promise<void> {
  await db.put(
    'kv',
    {
      pickups: $state.snapshot(collector.pickups),
      catalog: $state.snapshot(collector.catalog),
      savedAt: collector.savedAt,
      notices: $state.snapshot(collector.notices),
      returnWaste: $state.snapshot(collector.returnWaste),
    },
    'state',
  );
}

async function counts(): Promise<void> {
  collector.pending = (await db.all<QueuedAction>('outbox')).length;
  collector.photosPending = (await db.all<StoredPhoto>('photos')).length;
}

/**
 * Actions and photos still on this phone, read from storage: right even on a screen
 * opened straight from a reload, before the collector list has loaded (COLL-6).
 */
export async function unsynced(): Promise<number> {
  await counts();
  return collector.pending + collector.photosPending;
}

/** The price the bank sampah set for a category at a moment, from the cached list (D-14). */
export function priceOn(categoryId: string, at: Date): number | null {
  const entry = collector.catalog.find((c) => c.id === categoryId);
  let price: number | null = null;
  for (const p of entry?.prices ?? []) {
    if (new Date(p.effectiveFrom).getTime() <= at.getTime()) price = p.pricePerKg;
  }
  return price;
}

function location(): Promise<{ lat: number; lng: number } | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 5_000, maximumAge: 60_000 },
    );
  });
}

/** Shows an action on the phone straight away, before the server has seen it. */
function applyLocally(action: QueuedAction): void {
  const pickup = collector.pickups.find((p) => p.id === action.pickupId);
  if (!pickup) return;
  switch (action.type) {
    case 'start':
      pickup.status = 'en_route';
      break;
    case 'arrived':
      pickup.status = 'arrived';
      pickup.arrivedAt = action.clientTime;
      break;
    case 'submit_weighing': {
      const items =
        (action.payload.items as Array<{
          categoryId: string;
          actualHg: number;
          pricePerKg: number;
        }>) ?? [];
      pickup.items = items.map((item) => ({
        categoryId: item.categoryId,
        name: collector.catalog.find((c) => c.id === item.categoryId)?.name ?? '',
        estimatedHg:
          pickup.items.find((i) => i.categoryId === item.categoryId)?.estimatedHg ?? null,
        actualHg: item.actualHg,
        pricePerKg: item.pricePerKg,
        subtotal: estimate(item.actualHg, item.pricePerKg),
      }));
      pickup.gross = pickup.items.reduce((sum, item) => sum + (item.subtotal ?? 0), 0);
      pickup.net = Math.max(pickup.gross - pickup.fee, 0);
      pickup.status = 'awaiting_confirmation';
      break;
    }
    case 'enter_code':
      if (action.payload.mode === 'offline') pickup.awaitingVerification = true;
      break;
    case 'fail':
      pickup.status = 'failed';
      break;
  }
}

/**
 * Saves an action and its photos, shows it, and sends it when there is a connection.
 * Photos are uploaded after the action that uses them has reached the server.
 */
export async function enqueue(
  type: ActionType,
  pickupId: string,
  payload: Record<string, unknown> = {},
  photos: Array<{ clientId: string; blob: Blob }> = [],
): Promise<void> {
  const seq = ((await db.get<number>('kv', 'seq')) ?? 0) + 1;
  await db.put('kv', seq, 'seq');
  const action: QueuedAction = {
    seq,
    actionId: uuid4(),
    type,
    pickupId,
    clientTime: new Date().toISOString(),
    location: await location(),
    payload,
  };
  for (const photo of photos) await db.put('photos', { ...photo, pickupId });
  await db.put('outbox', action);
  applyLocally(action);
  delete collector.notices[pickupId];
  await counts();
  await save();
  void sync();
}

function note(pickupId: string, text: string): void {
  collector.notices[pickupId] = text;
}

function handle(result: SyncResult, action: QueuedAction | undefined): void {
  const pickupId = action?.pickupId;
  if (!pickupId) return;
  const index = collector.pickups.findIndex((p) => p.id === pickupId);
  const address = collector.pickups[index]?.address.text ?? '';

  if (result.pickup === null || result.reason === 'reassigned' || result.reason === 'cancelled') {
    if (index >= 0) collector.pickups.splice(index, 1);
  } else if (result.pickup) {
    if (index >= 0) collector.pickups[index] = result.pickup;
    else collector.pickups.push(result.pickup);
  }

  if (result.reason === 'reassigned') note(pickupId, t('collector.notice_reassigned'));
  else if (result.reason === 'cancelled') {
    note(pickupId, t('collector.notice_cancelled'));
    if (
      result.details?.returnWaste === true &&
      !collector.returnWaste.some((r) => r.id === pickupId)
    ) {
      collector.returnWaste.push({ id: pickupId, address });
    }
  } else if (result.status === 'rejected') {
    note(
      pickupId,
      errorText(
        new ApiError(
          409,
          'REJECTED',
          result.messageKey ?? 'error.request_failed',
          result.details ?? {},
        ),
      ),
    );
  } else if (result.status === 'code_valid') note(pickupId, t('collector.notice_completed'));
  else if (result.status === 'code_invalid') {
    const left = Number(result.details?.attemptsLeft ?? 0);
    note(pickupId, t('collector.notice_code_wrong', { n: left }));
  } else if (result.status === 'code_locked') note(pickupId, t('collector.notice_code_locked'));
  else if (result.status === 'code_ignored') note(pickupId, t('collector.notice_code_ignored'));

  // Closed pickups leave the list once their result is shown.
  collector.pickups = collector.pickups.filter((p) =>
    ['assigned', 'en_route', 'arrived', 'awaiting_confirmation'].includes(p.status),
  );
}

async function uploadPhotos(): Promise<void> {
  for (const photo of await db.all<StoredPhoto>('photos')) {
    // A pickup with queued actions may not have the photo's record on the server yet.
    if ((await db.all<QueuedAction>('outbox')).some((a) => a.pickupId === photo.pickupId)) continue;
    if (await uploadPhoto(photo.clientId, photo.blob, deviceId())) {
      await db.remove('photos', photo.clientId);
    }
  }
}

let syncing: Promise<void> | null = null;

/** Sends the queue in order, 50 actions at a time, then any photos (DESIGN 6.1). */
export function sync(): Promise<void> {
  // Checked before a run starts: a run that returned early would never clear `syncing`,
  // and nothing would be sent again until the app was reopened.
  if (!navigator.onLine) return syncing ?? Promise.resolve();
  syncing ??= (async () => {
    collector.syncing = true;
    try {
      for (;;) {
        const queued = (await db.all<QueuedAction>('outbox')).sort((a, b) => a.seq - b.seq);
        if (queued.length === 0) break;
        const batch = queued.slice(0, BATCH);
        const response = await api<{ results: SyncResult[] }>('POST', '/v1/sync', {
          actions: batch.map(
            ({ seq, actionId, type, pickupId, clientTime, location, payload }) => ({
              seq,
              actionId,
              type,
              pickupId,
              clientTime,
              location,
              payload,
            }),
          ),
        });
        for (const result of response.results) {
          const action = batch.find((a) => a.actionId === result.actionId);
          if (action) await db.remove('outbox', action.seq);
          handle(result, action);
        }
      }
      await uploadPhotos();
      collector.online = true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) collector.online = false;
    } finally {
      collector.syncing = false;
      await counts();
      await save();
      syncing = null;
    }
  })();
  return syncing;
}

/** Sends what is queued, then reloads the assigned pickups and the price list. */
export async function refresh(): Promise<void> {
  await sync();
  if (collector.pending > 0 || !navigator.onLine) return;
  try {
    const state = await api<{
      serverTime: string;
      pickups: CollectorPickup[];
      catalog: CatalogEntry[];
    }>('GET', '/v1/collector/state');
    collector.pickups = state.pickups;
    collector.catalog = state.catalog;
    collector.savedAt = state.serverTime;
    collector.online = true;
    await save();
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) collector.online = false;
  }
}

let booted = false;

/** Loads what the phone kept, asks the browser not to clear it, and starts syncing. */
export async function boot(): Promise<void> {
  if (booted) return;
  booted = true;
  collector.online = navigator.onLine;
  try {
    const saved = await db.get<{
      pickups: CollectorPickup[];
      catalog: CatalogEntry[];
      savedAt: string | null;
      notices: Record<string, string>;
      returnWaste: Array<{ id: string; address: string }>;
    }>('kv', 'state');
    if (saved) {
      collector.pickups = saved.pickups;
      collector.catalog = saved.catalog;
      collector.savedAt = saved.savedAt;
      collector.notices = saved.notices ?? {};
      collector.returnWaste = saved.returnWaste ?? [];
    }
    await counts();
  } catch {
    // IndexedDB unavailable: the app still works online.
  }
  collector.loaded = true;
  void navigator.storage?.persist?.().catch(() => false);
  window.addEventListener('online', () => {
    collector.online = true;
    void refresh();
  });
  window.addEventListener('offline', () => {
    collector.online = false;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refresh();
  });
  setInterval(() => void refresh(), 15 * 60_000);
  setInterval(() => {
    if (collector.pending > 0 || collector.photosPending > 0) void sync();
  }, 30_000);
  await refresh();
}

/** Marks a returned-waste notice as done. */
export async function returned(pickupId: string): Promise<void> {
  collector.returnWaste = collector.returnWaste.filter((r) => r.id !== pickupId);
  await save();
}

/** On sign-out, once nothing is waiting (COLL-6). */
export async function forgetCollector(): Promise<void> {
  try {
    await db.clearAll();
  } catch {
    // Nothing to clear.
  }
  collector.pickups = [];
  collector.catalog = [];
  collector.pending = 0;
  collector.photosPending = 0;
}

export { uuid4 as newClientId };
