import { describe, expect, it } from 'vitest';
import {
  afterPhoneSignIn,
  afterStaffSignIn,
  firstName,
  isPublicPath,
  loginPathFor,
  safeReturnPath,
} from './nav';
import type { Me } from './types';

function me(overrides: Partial<Me> = {}): Me {
  return {
    id: '0190a0a0-0000-7000-8000-000000000001',
    name: 'Sari Wulandari',
    phoneMasked: '0812••••7890',
    status: 'active',
    mode: 'depositor',
    modes: ['depositor'],
    bankSampahId: null,
    hasPin: true,
    isMinor: false,
    guardianConsent: null,
    ...overrides,
  };
}

describe('public pages', () => {
  it('lets anyone open the sign-in, registration, guardian and legal pages', () => {
    for (const path of [
      '/masuk',
      '/masuk/kode',
      '/daftar',
      '/wali/abc',
      '/admin/masuk',
      '/syarat',
    ]) {
      expect(isPublicPath(path), path).toBe(true);
    }
  });

  it('needs a session everywhere else', () => {
    for (const path of [
      '/',
      '/akun',
      '/mode',
      '/admin',
      '/operator/reset-pin',
      '/masukan',
      '/wali',
    ]) {
      expect(isPublicPath(path), path).toBe(false);
    }
  });
});

describe('return after sign-in (DESIGN 10.7)', () => {
  it('keeps a page of this app', () => {
    expect(safeReturnPath('/akun/nomor')).toBe('/akun/nomor');
    expect(safeReturnPath('/admin?tab=1')).toBe('/admin?tab=1');
  });

  it('refuses other sites and sign-in pages', () => {
    for (const value of [
      '//evil.example',
      'https://evil.example',
      '/\\evil.example',
      '/masuk',
      null,
      '',
    ]) {
      expect(safeReturnPath(value), String(value)).toBeNull();
    }
  });

  it('sends phone pages to the phone sign-in and admin pages to the admin sign-in', () => {
    expect(loginPathFor('/akun')).toBe('/masuk?lanjut=%2Fakun');
    expect(loginPathFor('/')).toBe('/masuk');
    expect(loginPathFor('/admin')).toBe('/admin/masuk?lanjut=%2Fadmin');
  });
});

describe('after sign-in', () => {
  it('asks people with two modes to pick one (AUTH-8)', () => {
    expect(afterPhoneSignIn(me({ modes: ['depositor', 'collector'] }), null)).toBe('/mode');
    expect(afterPhoneSignIn(me({ modes: ['depositor', 'collector'] }), '/akun')).toBe(
      '/mode?lanjut=%2Fakun',
    );
  });

  it('goes back where the person was, or home', () => {
    expect(afterPhoneSignIn(me(), '/akun')).toBe('/akun');
    expect(afterPhoneSignIn(me(), '//evil.example')).toBe('/');
  });

  it('keeps web admin sign-ins inside the admin', () => {
    expect(afterStaffSignIn('/admin/laporan')).toBe('/admin/laporan');
    expect(afterStaffSignIn('/akun')).toBe('/admin');
    expect(afterStaffSignIn(null)).toBe('/admin');
  });

  it('greets by first name', () => {
    expect(firstName('  Sari Wulandari ')).toBe('Sari');
  });
});
