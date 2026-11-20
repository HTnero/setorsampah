<script lang="ts">
  /**
   * Account deletion (AUTH-11, PRD 7.3). Refused while money remains, unless the
   * depositor explicitly gives it up.
   */
  import { goto } from '$app/navigation';
  import { formatRupiah } from '@setorsampah/shared';
  import PinPad from '$lib/components/PinPad.svelte';
  import { api, ApiError } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { signedOut } from '$lib/session.svelte';

  let pin = $state('');
  let balance = $state<number | null>(null);
  let forfeit = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const ready = $derived(pin.length === 6 && (balance === null || forfeit));

  async function remove(): Promise<void> {
    if (!ready) return;
    busy = true;
    error = null;
    try {
      await api('POST', '/v1/me/delete', { pin, forfeitBalance: forfeit });
      signedOut(t('account.deleted'));
      await goto('/masuk', { replaceState: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'BALANCE_REMAINING') {
        const amount = err.details.balance;
        balance = typeof amount === 'number' ? amount : 0;
      } else {
        error = errorText(err);
      }
      pin = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('delete.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <h1>{t('delete.title')}</h1>
    <a class="btn link" href="/akun">{t('common.back')}</a>
  </header>

  <section class="card">
    <p>{t('delete.removed')}</p>
    <p class="muted">{t('delete.kept')}</p>
    <p><strong>{t('delete.irreversible')}</strong></p>
  </section>

  {#if balance !== null}
    <p class="banner warning" role="alert">
      {t('delete.balance', { amount: formatRupiah(balance) })}
    </p>
    <label class="check">
      <input type="checkbox" bind:checked={forfeit} />
      <span>{t('delete.forfeit', { amount: formatRupiah(balance) })}</span>
    </label>
  {/if}

  <PinPad bind:value={pin} label={t('delete.pin_label')} disabled={busy} />

  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  <button class="btn danger" type="button" disabled={busy || !ready} onclick={() => void remove()}>
    {t('delete.confirm')}
  </button>
</main>
