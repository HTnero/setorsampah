<script lang="ts">
  /**
   * Forgotten PIN (AUTH-5, DESIGN 8.1). With no balance the code is enough; with a
   * balance an operator of a bank sampah holding it checks the person first.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import PinSetup from '$lib/components/PinSetup.svelte';
  import { api, ApiError } from '$lib/api';
  import { errorText, isProofExpired } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { afterPhoneSignIn } from '$lib/nav';
  import { signedIn, signInFlow } from '$lib/session.svelte';
  import type { PinResetResult, SignedIn } from '$lib/types';

  type View = 'checking' | 'set' | 'waiting' | 'failed';

  let view = $state<View>('checking');
  let approved = $state(false);
  let banks = $state<Array<{ id: string; name: string }>>([]);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let expired = $state(false);

  onMount(() => {
    if (!signInFlow.proof) {
      void goto('/masuk', { replaceState: true });
      return;
    }
    void check();
  });

  async function check(): Promise<void> {
    view = 'checking';
    error = null;
    try {
      const result = await api<PinResetResult>('POST', '/v1/auth/pin-reset', {
        proof: signInFlow.proof,
      });
      if (result.route === 'direct') {
        view = 'set';
      } else {
        banks = result.bankSampah;
        approved = result.status === 'approved';
        view = approved ? 'set' : 'waiting';
      }
    } catch (err) {
      error = errorText(err);
      expired = isProofExpired(err);
      view = 'failed';
    }
  }

  async function save(pin: string): Promise<void> {
    busy = true;
    error = null;
    try {
      const result = await api<SignedIn>('POST', '/v1/auth/pin-reset/complete', {
        proof: signInFlow.proof,
        pin,
      });
      signedIn(result.me);
      await goto(afterPhoneSignIn(result.me, signInFlow.returnTo), { replaceState: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PIN_RESET_NEEDS_APPROVAL') {
        view = 'waiting';
        return;
      }
      error = errorText(err);
      if (isProofExpired(err)) {
        expired = true;
        view = 'failed';
      }
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('reset.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header>
    <h1>{t('reset.title')}</h1>
  </header>

  {#if view === 'checking'}
    <p class="loading" role="status">{t('reset.checking')}</p>
  {:else if view === 'set'}
    <p class="muted">{approved ? t('reset.approved') : t('reset.direct')}</p>
    <p class="muted small">{t('pin.create_hint')}</p>
    <PinSetup {busy} {error} onDone={(pin) => void save(pin)} />
  {:else if view === 'waiting'}
    <section class="card" aria-labelledby="waiting-title">
      <h2 id="waiting-title">{t('reset.waiting_title')}</h2>
      <p>{t('reset.waiting_body')}</p>
      <ul>
        {#each banks as bank (bank.id)}
          <li>{bank.name}</li>
        {/each}
      </ul>
      <p class="muted small">{t('reset.waiting_after')}</p>
    </section>
    <a class="btn secondary" href="/masuk">{t('common.back')}</a>
  {:else}
    <p class="banner danger" role="alert">{error}</p>
    <div class="actions">
      {#if expired}
        <a class="btn" href="/masuk">{t('otp.resend')}</a>
      {:else}
        <button class="btn" type="button" onclick={() => void check()}>{t('common.retry')}</button>
      {/if}
    </div>
  {/if}
</main>
