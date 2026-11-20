<script lang="ts">
  /** Sign in on a new device: the PIN after the code (AUTH-1, AUTH-4, DESIGN 8.1). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import PinPad from '$lib/components/PinPad.svelte';
  import { api, ApiError } from '$lib/api';
  import { errorText, isProofExpired } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { afterPhoneSignIn } from '$lib/nav';
  import { signedIn, signInFlow } from '$lib/session.svelte';
  import type { SignedIn } from '$lib/types';

  let pin = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let resetNeeded = $state(false);
  let expired = $state(false);

  onMount(() => {
    if (!signInFlow.proof) void goto('/masuk', { replaceState: true });
  });

  async function submit(value: string): Promise<void> {
    if (!signInFlow.proof) return;
    busy = true;
    error = null;
    try {
      const result = await api<SignedIn>('POST', '/v1/auth/pin/login', {
        proof: signInFlow.proof,
        pin: value,
      });
      signedIn(result.me);
      await goto(afterPhoneSignIn(result.me, signInFlow.returnTo), { replaceState: true });
    } catch (err) {
      error = errorText(err);
      resetNeeded = err instanceof ApiError && err.code === 'PIN_RESET_REQUIRED';
      expired = isProofExpired(err);
      pin = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('pin.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header>
    <h1>{t('pin.title')}</h1>
    <p class="muted">{t('pin.new_device')}</p>
  </header>

  {#if !expired}
    <PinPad
      bind:value={pin}
      label={t('pin.title')}
      disabled={busy || resetNeeded}
      onComplete={(value) => void submit(value)}
    />
  {/if}

  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  <div class="actions">
    {#if expired}
      <a class="btn" href="/masuk">{t('otp.resend')}</a>
    {:else if resetNeeded}
      <a class="btn" href="/masuk/lupa-pin">{t('pin.reset_link')}</a>
    {:else}
      <a class="btn link" href="/masuk/lupa-pin">{t('pin.forgot')}</a>
    {/if}
  </div>
</main>
