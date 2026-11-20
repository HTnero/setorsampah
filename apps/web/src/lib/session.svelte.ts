/**
 * Who is signed in, shared by every page. The session cookie is HttpOnly, so the app
 * learns who it belongs to from GET /v1/me. The last answer is kept in storage, without
 * anything secret, so the app still opens offline (PRD PWA-2).
 */
import { api, ApiError } from './api';
import type { Me, OtpChallenge } from './types';

const ME_KEY = 'ss_me';

export const session = $state<{ me: Me | null; checked: boolean; notice: string | null }>({
  me: null,
  checked: false,
  notice: null,
});

/**
 * The sign-in steps in progress. The proof lives in memory only, so a reload starts
 * over from the phone number.
 */
export const signInFlow = $state<{
  phone: string;
  challenge: OtpChallenge | null;
  proof: string | null;
  returnTo: string | null;
}>({ phone: '', challenge: null, proof: null, returnTo: null });

function remember(me: Me | null): void {
  try {
    if (me) localStorage.setItem(ME_KEY, JSON.stringify(me));
    else localStorage.removeItem(ME_KEY);
  } catch {
    // Storage can be unavailable (private mode); the session still works.
  }
}

function remembered(): Me | null {
  try {
    const raw = localStorage.getItem(ME_KEY);
    return raw ? (JSON.parse(raw) as Me) : null;
  } catch {
    return null;
  }
}

export async function loadSession(): Promise<void> {
  try {
    const me = await api<Me>('GET', '/v1/me');
    session.me = me;
    remember(me);
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) {
      session.me = remembered();
    } else {
      session.me = null;
      remember(null);
    }
  }
  session.checked = true;
}

export function signedIn(me: Me): void {
  session.me = me;
  session.checked = true;
  remember(me);
  signInFlow.challenge = null;
  signInFlow.proof = null;
}

export function signedOut(notice: string | null = null): void {
  session.me = null;
  session.checked = true;
  session.notice = notice;
  remember(null);
}

/** A one-time message for the next page, such as "Nomor HP diganti". */
export function takeNotice(): string | null {
  const notice = session.notice;
  session.notice = null;
  return notice;
}

export async function logout(): Promise<void> {
  try {
    await api('POST', '/v1/auth/logout');
  } catch {
    // Signing out locally still matters when the server can't be reached.
  }
}
