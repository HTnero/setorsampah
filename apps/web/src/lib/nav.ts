/** Where people go before and after signing in (DESIGN 10.2, 10.7). */
import type { Me, Mode } from './types';

const PUBLIC_PREFIXES = ['/masuk', '/daftar', '/wali/', '/admin/masuk', '/syarat', '/privasi'];

/** Pages anyone can open without signing in. */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((prefix) =>
    prefix.endsWith('/')
      ? pathname.startsWith(prefix)
      : pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/**
 * A path to come back to after signing in, only if it is a page of this app: never
 * another site (`//evil.example`) and never a sign-in page.
 */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return null;
  }
  const pathname = value.split(/[?#]/)[0] ?? '';
  if (isPublicPath(pathname)) return null;
  return value;
}

/** The sign-in page for a page that needs a session, remembering where to return. */
export function loginPathFor(pathWithSearch: string): string {
  const pathname = pathWithSearch.split(/[?#]/)[0] ?? '';
  const base = isAdminPath(pathname) ? '/admin/masuk' : '/masuk';
  const back = safeReturnPath(pathWithSearch);
  return back && back !== '/' ? `${base}?lanjut=${encodeURIComponent(back)}` : base;
}

export function homeFor(mode: Mode): string {
  return mode === 'admin' ? '/admin' : '/';
}

/**
 * After signing in on a phone: people with more than one mode pick one first; everyone
 * else goes back where they were, or home.
 */
export function afterPhoneSignIn(me: Me, returnTo: string | null): string {
  const back = safeReturnPath(returnTo);
  if (me.modes.length > 1) {
    return back ? `/mode?lanjut=${encodeURIComponent(back)}` : '/mode';
  }
  return back ?? homeFor(me.mode);
}

/** After signing in to the web admin. */
export function afterStaffSignIn(returnTo: string | null): string {
  const back = safeReturnPath(returnTo);
  return back && back.startsWith('/admin') ? back : '/admin';
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
