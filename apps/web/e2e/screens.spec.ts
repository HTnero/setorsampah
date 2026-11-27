/**
 * Every screen, as each role sees it, on a 360 px phone (stage 7.2; PRD 8.7 layout,
 * PRD 9 accessibility): no sideways scrolling, text of at least 16 px (14 px for the
 * small hints), touch targets of at least 44 px, and no WCAG 2.1 A or AA problem
 * found by axe-core. Screens that need data use what global-setup made.
 */
import { expect, test } from '@playwright/test';
import { axeProblems, layoutProblems } from './support/checks';
import { localOnly, settled, stateFile, world, type Role, type World } from './support/world';

type Who = Role | 'signed-out';

/** Paths with placeholders, filled in from global-setup's data when the test runs. */
const SCREENS: Record<Who, string[]> = {
  'signed-out': [
    '/masuk',
    '/admin/masuk',
    '/syarat',
    '/privasi',
    '/wali/tautan-tidak-berlaku-123456',
  ],
  depositor: [
    '/',
    '/setor',
    '/harga',
    '/alamat',
    '/saldo',
    '/saldo/:bank',
    '/saldo/:bank/cairkan',
    '/riwayat',
    '/penjemputan/:completed',
    '/penjemputan/:completed/sengketa',
    '/penjemputan/:assigned',
    '/akun',
    '/akun/nomor',
    '/akun/hapus',
  ],
  collector: ['/petugas', '/petugas/:assigned', '/petugas/serah-terima', '/akun'],
  operator: [
    '/',
    '/operator/penjemputan',
    '/operator/jadwal',
    '/operator/pencairan',
    '/operator/serah-terima',
    '/operator/sengketa',
    '/operator/reset-pin',
    '/operator/pengaturan',
    '/operator/laporan',
  ],
  admin: [
    '/admin',
    '/admin/bank-sampah',
    '/admin/bank-sampah/:bank',
    '/admin/kategori',
    '/admin/pengguna',
    '/admin/pencairan',
    '/admin/sengketa',
    '/admin/fraud',
    '/admin/audit',
    '/admin/laporan',
  ],
};

function fill(path: string, w: World): string {
  return path
    .replace(':bank', w.bankSampahId)
    .replace(':completed', w.completedPickupId)
    .replace(':assigned', w.assignedPickupId);
}

for (const [who, paths] of Object.entries(SCREENS) as Array<[Who, string[]]>) {
  test.describe(`${who} screens`, () => {
    if (who !== 'signed-out') test.use({ storageState: stateFile(who) });

    for (const path of paths) {
      test(path, async ({ page, context }) => {
        await localOnly(context);
        const url = fill(path, world());
        await page.goto(url);
        await settled(page);
        // The screen itself, not a redirect to sign-in or elsewhere.
        expect(new URL(page.url()).pathname).toBe(url);
        await expect(page.locator('h1').first()).toBeVisible();

        const problems = [...(await layoutProblems(page)), ...(await axeProblems(page))];
        expect(problems, `${problems.length} problem(s) on ${path}`).toEqual([]);
      });
    }
  });
}
