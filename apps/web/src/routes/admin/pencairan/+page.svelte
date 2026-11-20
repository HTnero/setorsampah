<script lang="ts">
  /**
   * Payout oversight (ADM-3): requests not paid after 3 days, and what each bank sampah
   * owes its depositors. The admin follows up outside the app (PRD 7.3).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { formatRupiah } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { METHOD_LABEL, shortDate, type PayoutMethod } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'admin') void goto('/admin', { replaceState: true });
  });

  interface Oversight {
    overdue: Array<{
      id: string;
      amount: number;
      method: PayoutMethod;
      createdAt: string;
      ageDays: number;
      bankSampahName: string;
      depositorName: string;
    }>;
    banks: Array<{
      id: string;
      name: string;
      status: string;
      outstanding: number;
      reserved: number;
      owedToBank: number;
      depositors: number;
    }>;
  }

  let data = $state<Oversight | null>(null);
  let error = $state<string | null>(null);

  onMount(() => {
    void (async () => {
      try {
        data = await api<Oversight>('GET', '/v1/admin/payouts/oversight');
      } catch (err) {
        error = errorText(err);
      }
    })();
  });
</script>

<svelte:head>
  <title>{t('adminpay.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide stack">
  <header class="top">
    <h1>{t('adminpay.title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if data}
    <section class="stack" aria-labelledby="overdue-title">
      <h2 id="overdue-title">{t('adminpay.overdue', { n: data.overdue.length })}</h2>
      {#if data.overdue.length === 0}
        <p class="muted">{t('adminpay.none_overdue')}</p>
      {:else}
        <ul class="list-plain">
          {#each data.overdue as row (row.id)}
            <li class="card">
              <div class="top">
                <strong>{row.bankSampahName}</strong>
                <span class="chip {row.ageDays >= 7 ? 'danger' : 'warning'}"
                  >{t('opspay.overdue', { n: row.ageDays })}</span
                >
              </div>
              <p class="small tabular">
                {row.depositorName} · {formatRupiah(row.amount)} · {t(METHOD_LABEL[row.method])} ·
                {shortDate(row.createdAt)}
              </p>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="stack" aria-labelledby="banks-title">
      <h2 id="banks-title">{t('adminpay.outstanding')}</h2>
      <p class="muted small">{t('adminpay.outstanding_hint')}</p>
      <ul class="list-plain">
        {#each data.banks as bank (bank.id)}
          <li class="card">
            <div class="top">
              <strong>{bank.name}</strong>
              <strong class="tabular">{formatRupiah(bank.outstanding)}</strong>
            </div>
            <p class="small muted">
              {t('adminpay.depositors', { n: bank.depositors })}
              {#if bank.reserved > 0}· {t('adminuser.reserved', {
                  amount: formatRupiah(bank.reserved),
                })}{/if}
              {#if bank.owedToBank > 0}· {t('adminuser.owed', {
                  amount: formatRupiah(bank.owedToBank),
                })}{/if}
              {#if bank.status === 'suspended'}· {t('adminpay.suspended')}{/if}
            </p>
          </li>
        {/each}
      </ul>
    </section>
  {:else if !error}
    <p class="loading" role="status">{t('common.loading')}</p>
  {/if}
</main>
