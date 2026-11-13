import { describe, expect, it } from 'vitest';
import { apiError, isApiErrorBody } from './errors';

describe('apiError', () => {
  it('builds the standard error envelope', () => {
    expect(apiError('WINDOW_FULL', 'booking.window_full', { windowId: 'w1' })).toEqual({
      error: {
        code: 'WINDOW_FULL',
        message_key: 'booking.window_full',
        details: { windowId: 'w1' },
      },
    });
  });

  it('defaults details to an empty object', () => {
    expect(apiError('INTERNAL', 'error.internal').error.details).toEqual({});
  });
});

describe('isApiErrorBody', () => {
  it('accepts an envelope and rejects other values', () => {
    expect(isApiErrorBody(apiError('X', 'y'))).toBe(true);
    expect(isApiErrorBody({ error: 'nope' })).toBe(false);
    expect(isApiErrorBody(null)).toBe(false);
  });
});
