import { t, type MessageKey } from './i18n';
import type { Mode } from './types';

/** The name and one-line description of each mode (DESIGN 10.2). */
export const MODE_LABELS: Record<Mode, { name: MessageKey; hint: MessageKey }> = {
  depositor: { name: 'mode.depositor', hint: 'mode.depositor_hint' },
  collector: { name: 'mode.collector', hint: 'mode.collector_hint' },
  operator: { name: 'mode.operator', hint: 'mode.operator_hint' },
  admin: { name: 'mode.admin', hint: 'mode.admin_hint' },
};

export function modeName(mode: Mode): string {
  return t(MODE_LABELS[mode].name);
}
