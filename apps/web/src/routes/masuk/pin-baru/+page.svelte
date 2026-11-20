<script lang="ts">
  /** First PIN for an account created by an operator, or a demo account (D-11). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import PinSetup from '$lib/components/PinSetup.svelte';
  import { api } from '$lib/api';
  import { errorText, isProofExpired } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { afterPhoneSignIn } from '$lib/nav';
  import { signedIn, signInFlow } from '$lib/session.svelte';
  import type { SignedIn } from '$lib/types';

  let busy = $state(false);
  let error = $state<string | null>(null);
  let expired = $state(false);

  onMount(() => {
    if (!signInFlow.proof) void goto('/masuk', { replaceState: true });
  });

  async function save(pin: string): Promise<void> {
    if (!signInFlow.proof) return;
    busy = true;
    error = null;
    try {
      const result = await api<SignedIn>('POST', '/v1/auth/pin/setup', {
        proof: signInFlow.proof,
        pin,
      });
      signedIn(result.me);
      await goto(afterPhoneSignIn(result.me, signInFlow.returnTo), { replaceState: true });
    } catch (err) {
      error = errorText(err);
      expired = isProofExpired(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('pin.create_title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header>
    <h1>{t('pin.create_title')}</h1>
    <p class="muted">{t('pin.first_time')}</p>
    <p class="muted small">{t('pin.create_hint')}</p>
  </header>

  {#if expired}
    <p class="banner danger" role="alert">{error}</p>
    <a class="btn" href="/masuk">{t('otp.resend')}</a>
  {:else}
    <PinSetup {busy} {error} onDone={(pin) => void save(pin)} />
  {/if}
</main>
