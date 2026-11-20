<script lang="ts">
  /**
   * One pickup (BOOK-5 to BOOK-8): its status and what happens next, the pickup code
   * card that works offline once loaded (BOOK-6), the assigned collector (BOOK-7), and
   * cancelling before Start.
   */
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import StatusChip from '$lib/components/StatusChip.svelte';
  import { api, ApiError } from '$lib/api';
  import { formatKg, formatRupiah, STATUS, windowLabel, type Pickup } from '$lib/booking';
  import { forgetCode, rememberCode, rememberedCode } from '$lib/codes';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';

  let pickup = $state<Pickup | null>(null);
  let offlineCode = $state<string | null>(null);
  let loading = $state(true);
  let busy = $state(false);
  let confirming = $state(false);
  let error = $state<string | null>(null);

  const id = $derived(page.params.id ?? '');
  const justBooked = $derived(page.url.searchParams.get('baru') === '1');

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      pickup = await api<Pickup>('GET', `/v1/pickups/${encodeURIComponent(id)}`);
      if (pickup.code) rememberCode(pickup.id, pickup.code);
      else forgetCode(pickup.id);
    } catch (err) {
      error = errorText(err);
      if (err instanceof ApiError && err.status === 0) offlineCode = rememberedCode(id);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  async function cancel(): Promise<void> {
    if (!pickup) return;
    busy = true;
    error = null;
    try {
      pickup = await api<Pickup>('POST', `/v1/pickups/${pickup.id}/cancel`);
      forgetCode(pickup.id);
      confirming = false;
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  const code = $derived(pickup?.code ?? offlineCode);
</script>

<svelte:head>
  <title>{t('pickup.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <h1>{t('pickup.title')}</h1>
    <a class="btn link" href="/riwayat">{t('nav.history')}</a>
  </header>

  {#if justBooked && pickup?.status === 'requested'}
    <p class="banner success" role="status">{t('pickup.booked')}</p>
  {/if}

  {#if code}
    <section class="card code-card" aria-labelledby="code-title">
      <h2 id="code-title">{t('pickup.code_title')}</h2>
      <p
        class="code tabular"
        aria-label={t('pickup.code_aria', { code: code.split('').join(' ') })}
      >
        {code}
      </p>
      <p class="small">{t('pickup.code_hint')}</p>
    </section>
  {/if}

  {#if loading}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if pickup}
    <section class="card">
      <div class="top">
        <StatusChip status={pickup.status} />
        <span class="muted small">{pickup.bankSampah.name}</span>
      </div>
      <p>{t(STATUS[pickup.status].hint)}</p>
      {#if pickup.collector}
        <p>{t('pickup.collector', { name: pickup.collector.name })}</p>
      {/if}
      <dl class="details">
        <div>
          <dt>{t('booking.when')}</dt>
          <dd class="tabular">
            {windowLabel(pickup.window.startAt, pickup.window.endAt, pickup.bankSampah.tz)}
          </dd>
        </div>
        <div>
          <dt>{t('booking.where')}</dt>
          <dd>{pickup.address.text}</dd>
        </div>
        {#each pickup.items as item (item.categoryId)}
          <div>
            <dt>{item.name}</dt>
            <dd class="tabular">
              {item.actualHg !== null ? formatKg(item.actualHg) : formatKg(item.estimatedHg ?? 0)}
              {#if item.subtotal !== null}· {formatRupiah(item.subtotal)}{/if}
            </dd>
          </div>
        {/each}
        <div>
          <dt>{t('booking.fee')}</dt>
          <dd class="tabular">{formatRupiah(pickup.fee)}</dd>
        </div>
        {#if pickup.net !== null}
          <div>
            <dt><strong>{t('pickup.net')}</strong></dt>
            <dd class="tabular"><strong>{formatRupiah(pickup.net)}</strong></dd>
          </div>
        {:else if pickup.estimateGross !== null}
          <div>
            <dt>{t('booking.estimate_net')}</dt>
            <dd class="tabular">{formatRupiah(Math.max(pickup.estimateGross - pickup.fee, 0))}</dd>
          </div>
        {/if}
      </dl>
      {#if pickup.note}
        <p class="muted small">{t('pickup.note', { note: pickup.note })}</p>
      {/if}
    </section>

    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}

    {#if pickup.canCancel}
      {#if confirming}
        <section class="card" aria-labelledby="cancel-title">
          <h2 id="cancel-title">{t('pickup.cancel_confirm_title')}</h2>
          <p>{t('pickup.cancel_confirm_body')}</p>
          <div class="row-buttons">
            <button
              class="btn secondary"
              type="button"
              disabled={busy}
              onclick={() => (confirming = false)}
            >
              {t('common.back')}
            </button>
            <button class="btn danger" type="button" disabled={busy} onclick={() => void cancel()}>
              {t('pickup.cancel_yes')}
            </button>
          </div>
        </section>
      {:else}
        <button class="btn secondary" type="button" onclick={() => (confirming = true)}>
          {t('pickup.cancel')}
        </button>
      {/if}
    {:else if pickup.status === 'cancelled'}
      <a class="btn" href="/setor">{t('pickup.book_again')}</a>
    {/if}
  {:else if error}
    <p class="banner danger" role="alert">{error}</p>
    <button class="btn secondary" type="button" onclick={() => void load()}
      >{t('common.retry')}</button
    >
  {/if}
</main>

<style>
  .code-card {
    text-align: center;
    border-color: var(--color-brand);
  }

  .code {
    font-size: 48px;
    font-weight: 700;
    letter-spacing: 0.3em;
    margin: 0;
  }
</style>
