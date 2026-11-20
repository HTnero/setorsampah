<script lang="ts">
  /** Pickup history, newest first, 20 at a time (BOOK-8, DESIGN 10.8). */
  import { onMount } from 'svelte';
  import StatusChip from '$lib/components/StatusChip.svelte';
  import { api } from '$lib/api';
  import { formatRupiah, windowLabel, type PickupSummary } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';

  let pickups = $state<PickupSummary[]>([]);
  let nextBefore = $state<string | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);

  async function load(before: string | null): Promise<void> {
    loading = true;
    error = null;
    try {
      const page = await api<{ pickups: PickupSummary[]; nextBefore: string | null }>(
        'GET',
        before ? `/v1/pickups?before=${encodeURIComponent(before)}` : '/v1/pickups',
      );
      pickups = before ? [...pickups, ...page.pickups] : page.pickups;
      nextBefore = page.nextBefore;
    } catch (err) {
      error = errorText(err);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load(null);
  });
</script>

<svelte:head>
  <title>{t('history.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <h1>{t('history.title')}</h1>

  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  {#if !loading && pickups.length === 0 && !error}
    <section class="card">
      <h2>{t('history.empty_title')}</h2>
      <ol class="small">
        <li>{t('history.how_1')}</li>
        <li>{t('history.how_2')}</li>
        <li>{t('history.how_3')}</li>
      </ol>
      <a class="btn" href="/setor">{t('home.book')}</a>
    </section>
  {:else}
    <ul class="list-plain">
      {#each pickups as pickup (pickup.id)}
        <li>
          <a class="option" href="/penjemputan/{pickup.id}">
            <span class="top">
              <StatusChip status={pickup.status} />
              <span class="tabular small">
                {formatRupiah(pickup.net ?? Math.max((pickup.estimateGross ?? 0) - pickup.fee, 0))}
              </span>
            </span>
            <span class="tabular">{windowLabel(pickup.window.startAt, pickup.window.endAt)}</span>
            <span class="muted small">{pickup.bankSampahName}</span>
          </a>
        </li>
      {/each}
    </ul>
  {/if}

  {#if loading}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if nextBefore}
    <button class="btn secondary" type="button" onclick={() => void load(nextBefore)}>
      {t('history.more')}
    </button>
  {/if}
</main>
