/**
 * The one error shape every API response uses (DESIGN.md 7.1).
 * Clients show the Bahasa Indonesia text for `message_key`, never `code`.
 */
export interface ApiErrorBody {
  error: {
    code: string;
    message_key: string;
    details: Record<string, unknown>;
  };
}

export function apiError(
  code: string,
  messageKey: string,
  details: Record<string, unknown> = {},
): ApiErrorBody {
  return { error: { code, message_key: messageKey, details } };
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) return false;
  const error = (value as { error: unknown }).error;
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message_key?: unknown }).message_key === 'string'
  );
}
