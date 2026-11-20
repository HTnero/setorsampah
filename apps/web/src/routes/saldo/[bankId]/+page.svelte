<script lang="ts">
  /** One balance's history, newest first, with the running balance (BAL-4, BAL-5). */
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { api } from '$lib/api';
  import { formatRupiah } from '$lib/booking';
  import { clockTime, errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import {
    availableEntries,
    ENTRY_LABEL,
    shortDate,
    type Balance,
    type LedgerEntry,
  } from '$lib/payouts';

  const bankId = $derived(page.params.bankId ?? '');
  let balance = $state<Balance | null>(null);
  let entries = $state<LedgerEntry[]>([]);
  let nextBefore = $state<number | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);

  async function loadEntries(before: number | null): Promise<void> {
    loading = true;
    try {
      const res = await api<{ entries: LedgerEntry[]; nextBefore: number | null }>(
        'GET',
        `/v1/balances/${bankId}/entries${before ? `?before=${before}` : ''}`,
      );
      entries = before ? [...entries, ...res.entries] : res.entries;
      nextBefore = res.nextBefore;
    } catch (err) {
      error = errorText(err);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void (async () => {
      try {
        const all = await api<{ balances: Balance[] }>('GET', '/v1/balances');
        balance = all.balances.find((b) => b.bankSampah.id === bankId) ?? null;
      } catch (err) {
        error = errorText(err);
      }
      await loadEntries(null);
    })();
  });

  const rows = $derived(availableEntries(entries));
</script>

<svelte:head>
  <title>{t('saldo.history')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <a class="btn link" href="/saldo">{t('common.back')}</a>
  <h1>{balance ? balance.bankSampah.name : t('saldo.history')}</h1>
  {#if balance}
    <p class="tabular">
      {t('saldo.available')}: <strong>{formatRupiah(balance.available)}</strong>
    </p>
  {/if}

  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if !loading && rows.length === 0 && !error}
    <p class="muted">{t('saldo.history_empty')}</p>
  {:else}
    <ul class="list-plain">
      {#each rows as entry (entry.id)}
        <li class="card">
          <div class="top">
            <span>{ENTRY_LABEL[entry.type] ? t(ENTRY_LABEL[entry.type]!) : entry.type}</span>
            <strong class="tabular"
              >{entry.amount > 0 ? '+' : ''}{formatRupiah(entry.amount)}</strong
            >
          </div>
          <div class="top muted small">
            <span>{shortDate(entry.createdAt)} {clockTime(entry.createdAt)}</span>
            <span class="tabular"
              >{t('saldo.balance_after', { amount: formatRupiah(entry.balanceAfter) })}</span
            >
          </div>
          {#if entry.reason}<p class="small">{entry.reason}</p>{/if}
          {#if entry.reference.type === 'pickup' && entry.type === 'pickup_credit'}
            <a class="btn link" href="/penjemputan/{entry.reference.id}">{t('saldo.see_pickup')}</a>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if loading}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if nextBefore}
    <button class="btn secondary" type="button" onclick={() => void loadEntries(nextBefore)}>
      {t('history.more')}
    </button>
  {/if}
</main>
