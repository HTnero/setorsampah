<script lang="ts">
  /**
   * Platform reports: the PRD 2.2 success metrics computed from events (ANL-1, DESIGN 11)
   * and any bank sampah's operator reports (OPS-6).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import ReportTables from '$lib/components/ReportTables.svelte';
  import { errorText } from '$lib/errors';
  import { t, type MessageKey } from '$lib/i18n';
  import { todayWib } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'admin') void goto('/admin', { replaceState: true });
  });

  interface Ratio {
    numerator: number;
    denominator: number;
    value: number | null;
    target: number;
    targetIs: 'at_least' | 'at_most';
  }

  const METRICS: Array<{ key: string; label: MessageKey }> = [
    { key: 'completionRate', label: 'metric.completion' },
    { key: 'arrivedWithinWindow', label: 'metric.arrived' },
    { key: 'secondPickupWithin30Days', label: 'metric.second' },
    { key: 'paidWithin3Days', label: 'metric.paid' },
    { key: 'confirmedReceived', label: 'metric.received' },
    { key: 'handoverVarianceWithin5Percent', label: 'metric.variance' },
    { key: 'disputedPickups', label: 'metric.disputed' },
  ];

  const today = todayWib();
  let from = $state(`${today.slice(0, 8)}01`);
  let to = $state(today);
  let metrics = $state<Record<string, Ratio> | null>(null);
  let banks = $state<Array<{ id: string; name: string }>>([]);
  let bank = $state<string | null>(null);
  let error = $state<string | null>(null);

  async function loadMetrics(): Promise<void> {
    error = null;
    try {
      metrics = (
        await api<{ metrics: Record<string, Ratio> }>(
          'GET',
          `/v1/admin/metrics?from=${from}&to=${to}`,
        )
      ).metrics;
    } catch (err) {
      error = errorText(err);
    }
  }

  const percent = (value: number | null) =>
    value === null
      ? '—'
      : `${(value * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
  const met = (r: Ratio) =>
    r.value === null ? null : r.targetIs === 'at_most' ? r.value <= r.target : r.value >= r.target;

  onMount(() => {
    void loadMetrics();
    void (async () => {
      try {
        banks = (
          await api<{ bankSampah: Array<{ id: string; name: string }> }>(
            'GET',
            '/v1/admin/bank-sampah',
          )
        ).bankSampah;
        bank = banks[0]?.id ?? null;
      } catch (err) {
        error = errorText(err);
      }
    })();
  });
</script>

<svelte:head>
  <title>{t('report.admin_title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide stack">
  <header class="top">
    <h1>{t('report.admin_title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  <section class="card stack" aria-labelledby="metrics-title">
    <h2 id="metrics-title">{t('metric.title')}</h2>
    <form
      class="row-fields"
      onsubmit={(event) => {
        event.preventDefault();
        void loadMetrics();
      }}
    >
      <div class="field">
        <label for="m-from">{t('report.from')}</label>
        <input id="m-from" type="date" bind:value={from} max={to} />
      </div>
      <div class="field">
        <label for="m-to">{t('report.to')}</label>
        <input id="m-to" type="date" bind:value={to} min={from} />
      </div>
      <button class="btn inline" type="submit">{t('report.show')}</button>
    </form>
    {#if metrics}
      <dl class="details">
        {#each METRICS as metric (metric.key)}
          {@const r = metrics[metric.key]}
          {#if r}
            <div>
              <dt>{t(metric.label)}</dt>
              <dd class="tabular">
                <strong>{percent(r.value)}</strong>
                <span class="muted small">
                  ({r.numerator}/{r.denominator} · {t(
                    r.targetIs === 'at_most' ? 'metric.at_most' : 'metric.at_least',
                    {
                      target: percent(r.target),
                    },
                  )})
                </span>
                {#if met(r) === false}<span class="chip warning">{t('metric.below')}</span>{/if}
              </dd>
            </div>
          {/if}
        {/each}
      </dl>
    {/if}
  </section>

  {#if banks.length > 0}
    <div class="field">
      <label for="bank">{t('adminuser.bank')}</label>
      <select id="bank" bind:value={bank}>
        {#each banks as b (b.id)}
          <option value={b.id}>{b.name}</option>
        {/each}
      </select>
    </div>
    {#if bank}
      <ReportTables bankSampahId={bank} />
    {/if}
  {/if}
</main>
