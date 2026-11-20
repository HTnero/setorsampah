<script lang="ts">
  /** Always-visible sync state on the collector screens (DESIGN 6.1, COLL-6). */
  import { collector, sync } from '$lib/collector/queue.svelte';
  import { t } from '$lib/i18n';

  const waiting = $derived(collector.pending + collector.photosPending);
  const tone = $derived(!collector.online ? 'offline' : waiting > 0 ? 'waiting' : 'done');
</script>

<button
  type="button"
  class="sync-pill {tone}"
  disabled={collector.syncing || !collector.online}
  onclick={() => void sync()}
  aria-live="polite"
>
  {#if !collector.online}
    ◌ {t('collector.sync_offline', { n: waiting })}
  {:else if collector.syncing}
    ◐ {t('collector.sync_running')}
  {:else if waiting > 0}
    ◐ {t('collector.sync_waiting', { n: waiting })}
  {:else}
    ✓ {t('collector.sync_done')}
  {/if}
</button>

<style>
  .sync-pill {
    position: sticky;
    top: 0;
    z-index: 950;
    width: 100%;
    min-height: var(--touch-min);
    border: none;
    font: inherit;
    font-weight: 600;
    font-size: var(--font-small);
    background: var(--color-success-bg);
    color: var(--color-success);
  }

  .sync-pill.waiting {
    background: var(--color-warning-bg);
    color: var(--color-warning);
  }

  .sync-pill.offline {
    background: var(--color-surface-muted);
    color: var(--color-text-muted);
  }
</style>
