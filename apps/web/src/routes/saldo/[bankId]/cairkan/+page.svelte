<script lang="ts">
  /**
   * Minta Pencairan (PRD 4.5): a method the bank sampah offers, the amount, the account
   * for a transfer, the payout note, then the PIN (PAY-1 to PAY-5, PAY-14).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import PinPad from '$lib/components/PinPad.svelte';
  import { api } from '$lib/api';
  import { formatRupiah } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import {
    METHOD_LABEL,
    parseRupiah,
    type Balance,
    type PayoutAccountView,
    type PayoutMethod,
  } from '$lib/payouts';

  const bankId = $derived(page.params.bankId ?? '');
  let balance = $state<Balance | null>(null);
  let saved = $state<PayoutAccountView | null>(null);
  let method = $state<PayoutMethod | null>(null);
  let amountText = $state('');
  let step = $state<'form' | 'pin'>('form');
  let pin = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  // The transfer account form, shown when there is none saved or it is being changed.
  let editing = $state(false);
  let provider = $state('');
  let accountNumber = $state('');
  let holderName = $state('');

  const amount = $derived(parseRupiah(amountText));
  const transfer = $derived(method === 'ewallet' || method === 'bank');
  const accountFits = $derived(saved !== null && saved.type === method);
  const amountProblem = $derived.by(() => {
    if (!balance || amountText.trim() === '') return null;
    if (amount === null) return t('saldo.amount_invalid');
    if (amount < balance.minPayout) {
      return t('payout.below_minimum_amount', { amount: formatRupiah(balance.minPayout) });
    }
    if (amount > balance.available) {
      return t('payout.above_available', { amount: formatRupiah(balance.available) });
    }
    return null;
  });
  const ready = $derived(
    balance !== null &&
      method !== null &&
      amount !== null &&
      amountProblem === null &&
      (!transfer || (accountFits && !editing)),
  );

  onMount(() => {
    void (async () => {
      try {
        const [all, account] = await Promise.all([
          api<{ balances: Balance[] }>('GET', '/v1/balances'),
          api<{ account: PayoutAccountView | null }>('GET', '/v1/payout-account'),
        ]);
        balance = all.balances.find((b) => b.bankSampah.id === bankId) ?? null;
        saved = account.account;
        if (balance?.payoutMethods.length === 1) method = balance.payoutMethods[0] ?? null;
      } catch (err) {
        error = errorText(err);
      }
    })();
  });

  function pickMethod(value: PayoutMethod): void {
    method = value;
    error = null;
    editing = (value === 'ewallet' || value === 'bank') && !(saved && saved.type === value);
    if (editing && saved?.type === value) {
      provider = saved.providerOrBank;
      holderName = saved.holderName;
    }
  }

  async function saveAccount(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (method !== 'ewallet' && method !== 'bank') return;
    busy = true;
    error = null;
    try {
      const res = await api<{ account: PayoutAccountView }>('PUT', '/v1/payout-account', {
        type: method,
        providerOrBank: provider.trim(),
        accountNumber: accountNumber.replace(/\s/g, ''),
        holderName: holderName.trim(),
      });
      saved = res.account;
      editing = false;
      accountNumber = '';
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function submit(entered: string): Promise<void> {
    if (!balance || !method || amount === null) return;
    busy = true;
    error = null;
    try {
      await api('POST', '/v1/payouts', {
        bankSampahId: balance.bankSampah.id,
        amount,
        method,
        pin: entered,
      });
      await goto('/saldo', { replaceState: true });
    } catch (err) {
      error = errorText(err);
      pin = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('saldo.request')} · {t('app.name')}</title>
</svelte:head>

<main class="page stack">
  <a class="btn link" href="/saldo">{t('common.back')}</a>
  <h1>{t('saldo.request')}</h1>

  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if balance === null}
    {#if !error}<p class="loading" role="status">{t('common.loading')}</p>{/if}
  {:else if step === 'form'}
    <p>
      {balance.bankSampah.name} · {t('saldo.available')}
      <strong class="tabular">{formatRupiah(balance.available)}</strong>
    </p>

    <fieldset class="field">
      <legend class="label">{t('saldo.method')}</legend>
      <div class="chips">
        {#each balance.payoutMethods as value (value)}
          <button
            type="button"
            class="day-chip"
            class:selected={method === value}
            aria-pressed={method === value}
            onclick={() => pickMethod(value)}>{t(METHOD_LABEL[value])}</button
          >
        {/each}
      </div>
      {#if balance.payoutMethods.length === 1 && balance.payoutMethods[0] === 'cash'}
        <p class="muted small">{t('saldo.cash_only')}</p>
      {/if}
    </fieldset>

    {#if transfer}
      {#if editing}
        <form class="card stack" onsubmit={saveAccount}>
          <h2>
            {method === 'bank' ? t('saldo.account_bank_title') : t('saldo.account_ewallet_title')}
          </h2>
          <div class="field">
            <label for="provider"
              >{method === 'bank' ? t('saldo.bank_name') : t('saldo.ewallet_name')}</label
            >
            <input id="provider" type="text" maxlength="60" required bind:value={provider} />
          </div>
          <div class="field">
            <label for="number">{t('saldo.account_number')}</label>
            <input
              id="number"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              maxlength="30"
              required
              bind:value={accountNumber}
            />
          </div>
          <div class="field">
            <label for="holder">{t('saldo.holder_name')}</label>
            <input id="holder" type="text" maxlength="120" required bind:value={holderName} />
            <p class="muted small">{t('saldo.holder_hint')}</p>
          </div>
          <button class="btn" type="submit" disabled={busy}>{t('common.save')}</button>
        </form>
      {:else if saved && accountFits}
        <div class="card">
          <p class="small muted">{t('saldo.send_to')}</p>
          <p>
            <strong>{saved.providerOrBank}</strong>
            <span class="tabular">{saved.accountMasked}</span><br />{saved.holderName}
          </p>
          <button
            class="btn link"
            type="button"
            onclick={() => {
              editing = true;
              provider = saved?.providerOrBank ?? '';
              holderName = saved?.holderName ?? '';
            }}>{t('saldo.change_account')}</button
          >
        </div>
      {/if}
    {/if}

    <div class="field">
      <label for="amount">{t('saldo.amount')}</label>
      <input
        id="amount"
        type="text"
        inputmode="numeric"
        placeholder={formatRupiah(balance.minPayout)}
        aria-describedby="amount-hint"
        bind:value={amountText}
      />
      <p id="amount-hint" class="muted small">
        {t('saldo.amount_hint', {
          min: formatRupiah(balance.minPayout),
          max: formatRupiah(balance.available),
        })}
      </p>
      <button
        class="btn link"
        type="button"
        onclick={() => {
          amountText = String(balance?.available ?? '');
        }}>{t('saldo.all')}</button
      >
      {#if amountProblem}<p class="small" role="alert">{amountProblem}</p>{/if}
    </div>

    {#if balance.payoutNote}
      <p class="banner small">{balance.payoutNote}</p>
    {/if}

    <button
      class="btn"
      type="button"
      disabled={!ready}
      onclick={() => {
        step = 'pin';
        pin = '';
      }}>{t('common.next')}</button
    >
  {:else}
    <section class="card">
      <dl class="details">
        <div>
          <dt>{t('saldo.amount')}</dt>
          <dd class="tabular">{formatRupiah(amount ?? 0)}</dd>
        </div>
        <div>
          <dt>{t('saldo.method')}</dt>
          <dd>{method ? t(METHOD_LABEL[method]) : ''}</dd>
        </div>
        {#if transfer && saved}
          <div>
            <dt>{t('saldo.send_to')}</dt>
            <dd>{saved.providerOrBank} {saved.accountMasked}</dd>
          </div>
        {/if}
      </dl>
    </section>
    <PinPad
      bind:value={pin}
      label={t('saldo.pin_label')}
      disabled={busy}
      onComplete={(entered) => void submit(entered)}
    />
    <button class="btn link" type="button" disabled={busy} onclick={() => (step = 'form')}
      >{t('common.back')}</button
    >
  {/if}
</main>
