import { id, type MessageKey } from './id';

export type { MessageKey };

/** Look up interface text; `{name}` placeholders are replaced from `params`. */
export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  let text: string = id[key];
  for (const [name, value] of Object.entries(params)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}
