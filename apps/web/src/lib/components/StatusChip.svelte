<script lang="ts">
  /** A pickup status: icon and label, never colour alone (DESIGN 10.1, 10.4). */
  import { STATUS, type PickupStatus } from '$lib/booking';
  import { t } from '$lib/i18n';

  let { status }: { status: PickupStatus } = $props();

  const ICONS = { info: '●', warning: '◐', success: '✓', danger: '✕' } as const;
  const entry = $derived(STATUS[status]);
</script>

<span class="chip {entry.tone}"
  ><span aria-hidden="true">{ICONS[entry.tone]}</span>{t(entry.label)}</span
>
