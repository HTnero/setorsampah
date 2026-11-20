/**
 * An error the API turns into the standard envelope (DESIGN 7.1) with its own status code.
 * `messageKey` names the Bahasa Indonesia text the client shows.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly messageKey: string;
  readonly details: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    messageKey: string,
    details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.messageKey = messageKey;
    this.details = details;
  }
}

export class ForbiddenError extends AppError {
  constructor(details: Record<string, unknown> = {}) {
    super(403, 'FORBIDDEN', 'error.forbidden', details);
    this.name = 'ForbiddenError';
  }
}
