/**
 * Connection details for the test database. Tests never touch the development database:
 * they use their own database (setorsampah_test by default) on the same server, created
 * fresh by test/global-setup.ts on every run.
 */
const adminUrl = new URL(
  process.env.TEST_DATABASE_ADMIN_URL ??
    'postgres://setorsampah:setorsampah_dev@localhost:5432/postgres',
);
const name = process.env.TEST_DATABASE_NAME ?? 'setorsampah_test';
const appRole = {
  name: process.env.APP_DB_USER ?? 'setorsampah_app',
  password: process.env.APP_DB_PASSWORD ?? 'setorsampah_app_dev',
};

function urlFor(database: string, user?: { name: string; password: string }): string {
  const url = new URL(adminUrl.toString());
  url.pathname = `/${database}`;
  if (user) {
    url.username = encodeURIComponent(user.name);
    url.password = encodeURIComponent(user.password);
  }
  return url.toString();
}

export const testDb = {
  name,
  appRole,
  /** Owner role, server's maintenance database: used to drop and create the test database. */
  adminUrl: adminUrl.toString(),
  /** Owner role, test database: migrations and cleanup between tests. */
  ownerUrl: urlFor(name),
  /** The app's restricted role, test database: what the code under test uses. */
  appUrl: urlFor(name, appRole),
};
