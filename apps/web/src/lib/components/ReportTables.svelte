<script lang="ts">
  /**
   * The operator reports for a date range, each table with its own CSV download (OPS-6).
   * Admins pass the bank sampah.
   */
  import { untrack } from 'svelte';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t, type MessageKey } from '$lib/i18n';
  import { todayWib } from '$lib/payouts';

  interface Props {
    bankSampahId?: string | null;
  }

  let { bankSampahId = null }: Props = $props();

  type Cell = string | number | null;
  type Table = { columns: string[]; rows: Cell[][] };

  const TITLES: Record<string, MessageKey> = {
    pickups_by_status: 'report.pickups_by_status',
    by_category: 'report.by_category',
    collectors: 'report.collectors',
    variance: 'report.variance',
    balances: 'report.balances',
    payouts_by_method: 'report.payouts_by_method',
    cancelled_after_weighing: 'report.cancelled_after_weighing',
  };
  const COLUMNS: Record<string, MessageKey> = {
    status: 'report.col_status',
    pickups: 'report.col_pickups',
    category: 'report.col_category',
    kg: 'report.col_kg',
    rupiah: 'report.col_rupiah',
    collector: 'report.col_collector',
    assigned: 'report.col_assigned',
    completed: 'report.col_completed',
    failed: 'report.col_failed',
    expired: 'report.col_expired',
    arrived_on_time_percent: 'report.col_on_time',
    handover_expected_kg: 'report.col_handover_kg',
    handover_variance_kg: 'report.col_variance_kg',
    received_at: 'report.col_received_at',
    expected_kg: 'report.col_expected_kg',
    received_kg: 'report.col_received_kg',
    variance_kg: 'report.col_variance_kg',
    variance_percent: 'report.col_variance_percent',
    note: 'report.col_note',
    depositor: 'report.col_depositor',
    available: 'report.col_available',
    requested: 'report.col_requested',
    owed_to_bank: 'report.col_owed',
    method: 'report.col_method',
    requests: 'report.col_requests',
    cancelled_at: 'report.col_cancelled_at',
    cancelled_by: 'report.col_cancelled_by',
    reason: 'report.col_reason',
    listed_at_handover: 'report.col_listed',
  };

  const today = todayWib();
  let from = $state(`${today.slice(0, 8)}01`);
  let to = $state(today);
  let tables = $state<Record<string, Table> | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);

  const query = $derived(
    `from=${from}&to=${to}${bankSampahId ? `&bankSampahId=${encodeURIComponent(bankSampahId)}` : ''}`,
  );

  async function load(): Promise<void> {
    loading = true;
    error = null;
    try {
      tables = (await api<{ tables: Record<string, Table> }>('GET', `/v1/reports?${query}`)).tables;
    } catch (err) {
      error = errorText(err);
    } finally {
      loading = false;
    }
  }

  const format = (value: Cell): string =>
    value === null ? '—' : typeof value === 'number' ? value.toLocaleString('id-ID') : value;

  // Loads on open and when the admin picks another bank sampah; dates load on Tampilkan.
  $effect(() => {
    void bankSampahId;
    untrack(() => void load());
  });
</script>

<form
  class="row-fields"
  onsubmit={(event) => {
    event.preventDefault();
    void load();
  }}
>
  <div class="field">
    <label for="from">{t('report.from')}</label>
    <input id="from" type="date" bind:value={from} max={to} />
  </div>
  <div class="field">
    <label for="to">{t('report.to')}</label>
    <input id="to" type="date" bind:value={to} min={from} />
  </div>
  <button class="btn inline" type="submit" disabled={loading}>{t('report.show')}</button>
</form>

{#if error}<p class="banner danger" role="alert">{error}</p>{/if}
{#if loading}<p class="loading" role="status">{t('common.loading')}</p>{/if}

{#if tables}
  {#each Object.entries(tables) as [name, table] (name)}
    <section class="card stack" aria-labelledby="report-{name}">
      <div class="top">
        <h2 id="report-{name}">{TITLES[name] ? t(TITLES[name]!) : name}</h2>
        <a class="btn link" href="/v1/reports/{name}/csv?{query}" download>{t('report.csv')}</a>
      </div>
      {#if table.rows.length === 0}
        <p class="muted small">{t('report.empty')}</p>
      {:else}
        <!-- A wide table scrolls sideways inside its box; keyboard users need to reach it
             (WCAG 2.1.1, axe scrollable-region-focusable). -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="table-scroll" role="region" aria-labelledby="report-{name}" tabindex="0">
          <table class="small tabular">
            <thead>
              <tr>
                {#each table.columns as column (column)}
                  <th scope="col">{COLUMNS[column] ? t(COLUMNS[column]!) : column}</th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each table.rows as row, i (i)}
                <tr>
                  {#each row as cell, j (j)}
                    <td>{format(cell)}</td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  {/each}
{/if}

<style>
  .table-scroll {
    overflow-x: auto;
  }

  .table-scroll:focus-visible {
    outline: 3px solid var(--color-info);
    outline-offset: 2px;
  }

  table {
    border-collapse: collapse;
    width: 100%;
  }

  th,
  td {
    text-align: left;
    padding: var(--space-1) var(--space-2);
    border-bottom: 1px solid var(--color-border);
    white-space: nowrap;
  }
</style>
