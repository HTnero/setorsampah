import { describe, expect, it } from 'vitest';
import { checkProductionConfig } from './config';

describe('production settings (stage 7.3)', () => {
  it('refuses to start in production with development secrets or plain-http cookies', () => {
    expect(() => checkProductionConfig({ NODE_ENV: 'production' })).toThrow(
      /AUTH_SECRET is the development value; PIN_PEPPER .*COOKIE_SECURE must be true/,
    );
    expect(() => checkProductionConfig({ NODE_ENV: 'development' })).not.toThrow();
  });
});
