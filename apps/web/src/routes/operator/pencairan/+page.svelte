<script lang="ts">
  /**
   * The operator's payout queue (PRD 4.7): cash with the in-person name check and a photo
   * of the signed slip (PAY-8), transfer with date, reference and the recipient name
   * check (PAY-9), and cancellation with a reason (PAY-7).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api, deviceId } from '$lib/api';
  import { formatRupiah } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import {
    METHOD_LABEL,
    PAYOUT_STATUS,
    shortDate,
    todayWib,
    type OpsPayout,
    type PayoutStatus,
  } from '$lib/payouts';
  import { compressPhoto, putImage } from '$lib/photo';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });

  const TABS: PayoutStatus[] = ['requested', 'paid', 'received', 'cancelled'];
  let tab = $state<PayoutStatus>('requested');
  let payouts = $state<OpsPayout[] | null>(null);
  let open = $state<OpsPayout | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  // The form for the open request.
  let nameChecked = $state(false);
  let slipReady = $state(false);
  let transferDate = $state(todayWib());
  let transferReference = $state('');
  let nameMatches = $state(false);
  let cancelling = $state(false);
  let cancelReason = $state('');

  async function load(): Promise<void> {
    error = null;
    try {
      payouts = (await api<{ payouts: OpsPayout[] }>('GET', `/v1/ops/payouts?status=${tab}`))
        .payouts;
    } catch (err) {
      error = errorText(err);
    }
  }

  async function openPayout(id: string): Promise<void> {
    error = null;
    notice = null;
    try {
      open = await api<OpsPayout>('GET', `/v1/ops/payouts/${id}`);
      nameChecked = false;
      slipReady = open.hasSlip;
      transferDate = todayWib();
      transferReference = '';
      nameMatches = false;
      cancelling = false;
      cancelReason = '';
    } catch (err) {
      error = errorText(err);
    }
  }

  async function onSlip(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || !open) return;
    busy = true;
    error = null;
    try {
      const blob = await compressPhoto(file);
      const ok = await putImage(`/v1/ops/payouts/${open.id}/slip`, blob, deviceId());
      slipReady = ok;
      if (!ok) error = t('opspay.slip_failed');
    } catch {
      error = t('opspay.slip_failed');
    } finally {
      busy = false;
      input.value = '';
    }
  }

  async function run(fn: () => Promise<void>, done: string): Promise<void> {
    busy = true;
    error = null;
    notice = null;
    try {
      await fn();
      notice = done;
      open = null;
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  function markPaid(event: SubmitEvent): void {
    event.preventDefault();
    const payout = open;
    if (!payout) return;
    const body =
      payout.method === 'cash'
        ? { nameChecked }
        : { transferDate, transferReference: transferReference.trim(), nameMatches };
    void run(() => api('POST', `/v1/ops/payouts/${payout.id}/paid`, body), t('opspay.marked_paid'));
  }

  function cancel(event: SubmitEvent): void {
    event.preventDefault();
    const payout = open;
    if (!payout) return;
    void run(
      () => api('POST', `/v1/ops/payouts/${payout.id}/cancel`, { reason: cancelReason.trim() }),
      t('opspay.cancelled'),
    );
  }

  onMount(() => {
    void load();
  });
</script>

<svelte:head>
  <title>{t('opspay.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page stack">
  <a class="btn link" href="/">{t('common.back')}</a>
  <h1>{t('opspay.title')}</h1>

  {#if notice}<p class="banner success" role="status">{notice}</p>{/if}
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if open}
    <section class="card stack" aria-labelledby="payout-title">
      <div class="top">
        <h2 id="payout-title">{open.depositorName}</h2>
        <strong class="tabular">{formatRupiah(open.amount)}</strong>
      </div>
      <p class="small">
        {t(METHOD_LABEL[open.method])} · {t('opspay.requested_on', {
          date: shortDate(open.createdAt),
        })}
      </p>

      {#if open.status === 'requested'}
        {#if open.method === 'cash'}
          <form class="stack" onsubmit={markPaid}>
            <ol class="small">
              <li>{t('opspay.cash_step_1')}</li>
              <li>{t('opspay.cash_step_2')}</li>
              <li>{t('opspay.cash_step_3')}</li>
            </ol>
            <label class="check">
              <input type="checkbox" bind:checked={nameChecked} />
              <span>{t('opspay.name_checked')}</span>
            </label>
            <div class="field">
              <label for="slip">{t('opspay.slip_photo')}</label>
              <input
                id="slip"
                type="file"
                accept="image/*"
                capture="environment"
                disabled={busy}
                onchange={(event) => void onSlip(event)}
              />
              {#if slipReady}<p class="small">{t('opspay.slip_ready')}</p>{/if}
            </div>
            <button class="btn" type="submit" disabled={busy || !nameChecked || !slipReady}
              >{t('opspay.mark_paid')}</button
            >
          </form>
        {:else if open.account}
          <form class="stack" onsubmit={markPaid}>
            <dl class="details">
              <div>
                <dt>{open.method === 'bank' ? t('saldo.bank_name') : t('saldo.ewallet_name')}</dt>
                <dd>{open.account.providerOrBank}</dd>
              </div>
              <div>
                <dt>{t('saldo.account_number')}</dt>
                <dd class="tabular">{open.account.accountNumber ?? open.account.accountMasked}</dd>
              </div>
              <div>
                <dt>{t('saldo.holder_name')}</dt>
                <dd><strong>{open.account.holderName}</strong></dd>
              </div>
            </dl>
            <p class="small">{t('opspay.transfer_hint')}</p>
            <div class="field">
              <label for="date">{t('opspay.transfer_date')}</label>
              <input id="date" type="date" required bind:value={transferDate} />
            </div>
            <div class="field">
              <label for="ref">{t('opspay.transfer_reference')}</label>
              <input id="ref" type="text" maxlength="100" required bind:value={transferReference} />
            </div>
            <label class="check">
              <input type="checkbox" bind:checked={nameMatches} />
              <span>{t('opspay.name_matches', { name: open.account.holderName })}</span>
            </label>
            <button
              class="btn"
              type="submit"
              disabled={busy || !nameMatches || transferReference.trim().length < 3}
              >{t('opspay.mark_paid')}</button
            >
          </form>
        {/if}

        {#if cancelling}
          <form class="stack" onsubmit={cancel}>
            <div class="field">
              <label for="cancel-reason">{t('opspay.cancel_reason')}</label>
              <textarea
                id="cancel-reason"
                rows="2"
                maxlength="200"
                required
                bind:value={cancelReason}
              ></textarea>
            </div>
            <button
              class="btn danger"
              type="submit"
              disabled={busy || cancelReason.trim().length < 3}>{t('opspay.cancel')}</button
            >
          </form>
        {:else}
          <button class="btn link danger-text" type="button" onclick={() => (cancelling = true)}
            >{t('opspay.cancel')}</button
          >
        {/if}
      {:else}
        <p>
          <span class="chip {PAYOUT_STATUS[open.status].tone}"
            >{t(PAYOUT_STATUS[open.status].label)}</span
          >
          {#if open.disputed}<span class="chip danger">{t('opspay.disputed')}</span>{/if}
        </p>
        {#if open.transferReference}
          <p class="small">{t('saldo.reference', { ref: open.transferReference })}</p>
        {/if}
      {/if}
      <button class="btn secondary" type="button" onclick={() => (open = null)}
        >{t('opspay.close')}</button
      >
    </section>
  {:else}
    <div class="chips" role="group" aria-label={t('opspay.filter')}>
      {#each TABS as value (value)}
        <button
          type="button"
          class="day-chip"
          class:selected={tab === value}
          aria-pressed={tab === value}
          onclick={() => {
            tab = value;
            payouts = null;
            void load();
          }}>{t(PAYOUT_STATUS[value].label)}</button
        >
      {/each}
    </div>

    {#if payouts === null}
      {#if !error}<p class="loading" role="status">{t('common.loading')}</p>{/if}
    {:else if payouts.length === 0}
      <p class="muted">{t('opspay.empty')}</p>
    {:else}
      <ul class="list-plain">
        {#each payouts as payout (payout.id)}
          <li>
            <button class="option" type="button" onclick={() => void openPayout(payout.id)}>
              <span class="top">
                <strong>{payout.depositorName}</strong>
                <span class="tabular">{formatRupiah(payout.amount)}</span>
              </span>
              <span class="small">
                {t(METHOD_LABEL[payout.method])}{payout.account
                  ? ` · ${payout.account.providerOrBank} ${payout.account.accountMasked}`
                  : ''}
              </span>
              <span class="muted small">
                {shortDate(payout.createdAt)}
                {#if tab === 'requested' && (payout.ageDays ?? 0) >= 3}
                  · <span class="chip danger"
                    >{t('opspay.overdue', { n: payout.ageDays ?? 0 })}</span
                  >
                {/if}
                {#if payout.disputed}· <span class="chip danger">{t('opspay.disputed')}</span>{/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</main>
