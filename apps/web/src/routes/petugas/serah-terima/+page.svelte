<script lang="ts">
  /**
   * The collector's day and Serah terima (COLL-7, HAND-1): pickups done, kg by category,
   * codes still waiting on this phone, and the handover. The button stays off until every
   * queued action has synced, so the server knows about all the waste being carried (D-15).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import SyncPill from '$lib/components/SyncPill.svelte';
  import { api } from '$lib/api';
  import { formatKg } from '$lib/booking';
  import { boot, collector, sync } from '$lib/collector/queue.svelte';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import type { Handover } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'collector') void goto('/', { replaceState: true });
  });

  interface Summary {
    date: string;
    completed: number;
    awaitingConfirmation: number;
    kgByCategory: Array<{ categoryId: string; name: string; hg: number }>;
    handover: {
      status: 'open' | 'due' | 'done';
      pickupsToHandOver: number;
      openId: string | null;
      lastCompletedAt: string | null;
    };
  }

  let summary = $state<Summary | null>(null);
  let handover = $state<Handover | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const verifying = $derived(collector.pickups.filter((p) => p.awaitingVerification).length);
  const queueEmpty = $derived(collector.pending === 0);

  async function load(): Promise<void> {
    error = null;
    try {
      const [s, h] = await Promise.all([
        api<Summary>('GET', '/v1/collector/summary'),
        api<{ handover: Handover | null }>('GET', '/v1/collector/handover'),
      ]);
      summary = s;
      handover = h.handover;
    } catch (err) {
      error = errorText(err);
    }
  }

  async function start(): Promise<void> {
    if (!queueEmpty) return;
    busy = true;
    error = null;
    try {
      handover = await api<Handover>('POST', '/v1/handovers/start');
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    void (async () => {
      await boot();
      if (collector.pending > 0 && collector.online) await sync();
      await load();
    })();
  });
</script>

<svelte:head>
  <title>{t('handover.title')} · {t('app.name')}</title>
</svelte:head>

<SyncPill />
<main class="page stack">
  <a class="btn link" href="/petugas">{t('common.back')}</a>
  <h1>{t('handover.title')}</h1>

  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if summary}
    <section class="card" aria-labelledby="today-title">
      <h2 id="today-title">{t('handover.today')}</h2>
      <dl class="details">
        <div>
          <dt>{t('handover.done_count')}</dt>
          <dd class="tabular">{summary.completed}</dd>
        </div>
        <div>
          <dt>{t('handover.awaiting_count')}</dt>
          <dd class="tabular">{summary.awaitingConfirmation}</dd>
        </div>
        <div>
          <dt>{t('collector.awaiting_verification')}</dt>
          <dd class="tabular">{verifying}</dd>
        </div>
        {#each summary.kgByCategory as row (row.categoryId)}
          <div>
            <dt>{row.name}</dt>
            <dd class="tabular">{formatKg(row.hg)}</dd>
          </div>
        {/each}
      </dl>
    </section>
  {:else if !error}
    <p class="loading" role="status">{t('common.loading')}</p>
  {/if}

  {#if handover}
    <section class="card stack" aria-labelledby="handover-title">
      <h2 id="handover-title">{t('handover.open_title')}</h2>
      <p>{t('handover.open_body')}</p>
      <dl class="details">
        {#each handover.lines as line (line.categoryId)}
          <div>
            <dt>{line.name}</dt>
            <dd class="tabular">{formatKg(line.expectedHg)}</dd>
          </div>
        {/each}
      </dl>
      {#if handover.pickups.some((p) => p.returned)}
        <p class="small">
          {t('opshand.returned', { n: handover.pickups.filter((p) => p.returned).length })}
        </p>
      {/if}
      <button class="btn secondary" type="button" onclick={() => void load()}
        >{t('handover.refresh')}</button
      >
    </section>
  {:else if summary}
    {#if summary.handover.status === 'due'}
      <p>{t('handover.due', { n: summary.handover.pickupsToHandOver })}</p>
      {#if !queueEmpty}
        <p class="banner warning small" role="status">
          {t('handover.sync_first', { n: collector.pending })}
        </p>
      {/if}
      <button class="btn" type="button" disabled={busy || !queueEmpty} onclick={() => void start()}
        >{t('handover.start')}</button
      >
    {:else}
      <p class="muted">{t('handover.nothing_due')}</p>
    {/if}
  {/if}
</main>
