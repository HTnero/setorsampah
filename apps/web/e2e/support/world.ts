/** What global-setup made, and the signed-in browser sessions it saved. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';

const STATE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '.state');

export type Role = 'depositor' | 'collector' | 'operator' | 'admin';

export interface World {
  bankSampahId: string;
  completedPickupId: string;
  assignedPickupId: string;
  payoutId: string;
  depositorId: string;
  collectorId: string;
}

export function world(): World {
  return JSON.parse(readFileSync(join(STATE_DIR, 'world.json'), 'utf8')) as World;
}

export function stateFile(role: Role): string {
  return join(STATE_DIR, `${role}.json`);
}

/** Only the app's own origin: map tiles and other outside requests are refused. */
export async function localOnly(context: BrowserContext): Promise<void> {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:4173\/)/, (route) => route.abort());
}

/** Waits until the screen has finished loading its data. */
export async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page
    .locator('.loading')
    .first()
    .waitFor({ state: 'detached', timeout: 15_000 })
    .catch(() => undefined);
  // Let Svelte finish the last update.
  await page.waitForTimeout(200);
}
