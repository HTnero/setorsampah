<script lang="ts">
  /**
   * Saldo: one balance per bank sampah, with what is held for a request and what is owed,
   * and each open payout's status and actions (BAL-1, BAL-6, PAY-6, PAY-7, PAY-10).
   */
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import { formatRupiah } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { METHOD_LABEL, PAYOUT_STATUS, shortDate, type Balance, type Payout } from '$lib/payouts';

  let balances = $state<Balance[] | null>(null);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let busy = $state(false);
  /** The payout whose "Tidak diterima" form is open. */
  let reporting = $state<string | null>(null);
  let reason = $state('');

  async function load(): Promise<void> {
    try {
      balances = (await api<{ balances: Balance[] }>('GET', '/v1/balances')).balances;
    } catch (err) {
      error = errorText(err);
    }
  }

  async function act(path: string, body: unknown, done: string): Promise<void> {
    busy = true;
    error = null;
    notice = null;
    try {
      await api('POST', path, body);
      notice = done;
      reporting = null;
      reason = '';
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  function cancel(payout: Payout): void {
    void act(`/v1/payouts/${payout.id}/cancel`, undefined, t('saldo.cancelled'));
  }

  function received(payout: Payout): void {
    void act(`/v1/payouts/${payout.id}/received`, undefined, t('saldo.received_thanks'));
  }

  function notReceived(event: SubmitEvent, payout: Payout): void {
    event.preventDefault();
    if (reason.trim().length < 3) {
      error = t('saldo.not_received_reason_required');
      return;
    }
    void act(
      `/v1/payouts/${payout.id}/not-received`,
      { reason: reason.trim() },
      t('saldo.dispute_opened'),
    );
  }

  onMount(() => {
    void load();
  });
</script>

<svelte:head>
  <title>{t('saldo.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <h1>{t('saldo.title')}</h1>
  <p class="muted small">{t('saldo.intro')}</p>

  {#if notice}<p class="banner success" role="status">{notice}</p>{/if}
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if balances === null}
    {#if !error}<p class="loading" role="status">{t('common.loading')}</p>{/if}
  {:else if balances.length === 0}
    <section class="card">
      <h2>{t('saldo.empty_title')}</h2>
      <p>{t('saldo.empty_body')}</p>
      <a class="btn" href="/setor">{t('home.book')}</a>
    </section>
  {:else}
    {#each balances as balance (balance.bankSampah.id)}
      <section class="card stack" aria-labelledby="bank-{balance.bankSampah.id}">
        <div class="top">
          <h2 id="bank-{balance.bankSampah.id}">{balance.bankSampah.name}</h2>
          <a class="btn link" href="/saldo/{balance.bankSampah.id}">{t('saldo.history')}</a>
        </div>
        <p class="tabular">
          <span class="muted small">{t('saldo.available')}</span><br />
          <strong class="amount">{formatRupiah(balance.available)}</strong>
        </p>
        {#if balance.reserved > 0}
          <p class="small tabular">
            {t('saldo.reserved', { amount: formatRupiah(balance.reserved) })}
          </p>
        {/if}
        {#if balance.owed > 0}
          <p class="banner warning small" role="status">
            {t('saldo.owed', { amount: formatRupiah(balance.owed) })}
          </p>
        {/if}

        {#each balance.payouts as payout (payout.id)}
          <div class="card stack">
            <div class="top">
              <span class="chip {PAYOUT_STATUS[payout.status].tone}"
                >{t(PAYOUT_STATUS[payout.status].label)}</span
              >
              <strong class="tabular">{formatRupiah(payout.amount)}</strong>
            </div>
            <p class="small">
              {t(METHOD_LABEL[payout.method])}{payout.account
                ? ` · ${payout.account.providerOrBank} ${payout.account.accountMasked}`
                : ''} · {shortDate(payout.createdAt)}
            </p>
            {#if payout.status === 'requested'}
              <p class="muted small">
                {payout.method === 'cash'
                  ? t('saldo.requested_cash')
                  : t('saldo.requested_transfer')}
              </p>
              <button
                class="btn secondary"
                type="button"
                disabled={busy}
                onclick={() => cancel(payout)}>{t('saldo.cancel_request')}</button
              >
            {:else if payout.status === 'paid'}
              <p class="small">
                {t('saldo.paid_on', { date: payout.paidAt ? shortDate(payout.paidAt) : '' })}
                {#if payout.transferReference}
                  · {t('saldo.reference', { ref: payout.transferReference })}
                {/if}
              </p>
              {#if payout.disputed}
                <p class="banner warning small" role="status">{t('saldo.disputed')}</p>
              {:else if reporting === payout.id}
                <form class="stack" onsubmit={(event) => notReceived(event, payout)}>
                  <div class="field">
                    <label for="reason-{payout.id}">{t('saldo.not_received_reason')}</label>
                    <textarea id="reason-{payout.id}" rows="2" maxlength="500" bind:value={reason}
                    ></textarea>
                  </div>
                  <button class="btn danger" type="submit" disabled={busy}
                    >{t('saldo.not_received_send')}</button
                  >
                  <button
                    class="btn link"
                    type="button"
                    onclick={() => {
                      reporting = null;
                    }}>{t('common.back')}</button
                  >
                </form>
              {:else}
                <p class="small">{t('saldo.did_you_receive')}</p>
                <div class="row-buttons">
                  <button class="btn" type="button" disabled={busy} onclick={() => received(payout)}
                    >{t('saldo.received')}</button
                  >
                  <button
                    class="btn secondary"
                    type="button"
                    disabled={busy}
                    onclick={() => {
                      reporting = payout.id;
                      reason = '';
                    }}>{t('saldo.not_received')}</button
                  >
                </div>
              {/if}
            {/if}
          </div>
        {/each}

        {#if !balance.payouts.some((p) => p.status === 'requested')}
          {#if balance.owed > 0}
            <!-- PAY-13: blocked while anything is owed. -->
          {:else if balance.available >= balance.minPayout}
            <a class="btn" href="/saldo/{balance.bankSampah.id}/cairkan">{t('saldo.request')}</a>
          {:else}
            <p class="muted small">
              {t('saldo.below_minimum', { amount: formatRupiah(balance.minPayout) })}
            </p>
          {/if}
        {/if}
      </section>
    {/each}
  {/if}
</main>

<style>
  .amount {
    font-size: 1.75rem;
  }
</style>
