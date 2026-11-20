<script lang="ts">
  /** Change the phone number: an OTP to the new number and the PIN (AUTH-6). */
  import { goto } from '$app/navigation';
  import { normalizePhone } from '@setorsampah/shared';
  import CodeField from '$lib/components/CodeField.svelte';
  import PinPad from '$lib/components/PinPad.svelte';
  import ResendCode from '$lib/components/ResendCode.svelte';
  import { focusOnMount } from '$lib/actions';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { session, signedIn } from '$lib/session.svelte';
  import type { Me, OtpChallenge } from '$lib/types';

  let phoneInput = $state('');
  let phone = $state<string | null>(null);
  let challenge = $state<OtpChallenge | null>(null);
  let code = $state('');
  let pin = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function sendCode(event?: SubmitEvent): Promise<void> {
    event?.preventDefault();
    error = null;
    const normalized = normalizePhone(phoneInput);
    if (!normalized) {
      error = t('login.phone_invalid');
      return;
    }
    busy = true;
    try {
      challenge = await api<OtpChallenge>('POST', '/v1/me/phone/otp', { phone: normalized });
      phone = normalized;
      code = '';
      pin = '';
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function confirm(value: string): Promise<void> {
    if (!challenge) return;
    busy = true;
    error = null;
    try {
      const updated = await api<Me>('POST', '/v1/me/phone', {
        challengeId: challenge.challengeId,
        code,
        pin: value,
      });
      signedIn(updated);
      session.notice = t('account.phone_changed');
      await goto('/akun', { replaceState: true });
    } catch (err) {
      error = errorText(err);
      pin = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('phone.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <h1>{t('phone.title')}</h1>
    <a class="btn link" href="/akun">{t('common.back')}</a>
  </header>

  {#if !challenge}
    <p class="muted">{t('phone.intro')}</p>
    <form class="stack" onsubmit={sendCode} novalidate>
      <div class="field">
        <label for="phone">{t('phone.new_label')}</label>
        <input
          id="phone"
          type="tel"
          inputmode="tel"
          autocomplete="tel"
          placeholder={t('login.phone_hint')}
          bind:value={phoneInput}
          use:focusOnMount
        />
      </div>
      {#if error}
        <p class="banner danger" role="alert">{error}</p>
      {/if}
      <button class="btn" type="submit" disabled={busy || phoneInput.trim() === ''}>
        {busy ? t('common.sending') : t('login.send_code')}
      </button>
    </form>
  {:else}
    <p class="muted">{t('phone.code_sent', { phone: challenge.phoneMasked ?? '' })}</p>
    <CodeField bind:value={code} label={t('otp.code_label')} disabled={busy} focus />
    <PinPad
      bind:value={pin}
      label={t('phone.pin_label')}
      disabled={busy || code.length !== 6}
      onComplete={(value) => void confirm(value)}
    />
    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}
    {#if phone}
      <ResendCode resendAfter={challenge.resendAfter} {busy} onResend={() => void sendCode()} />
    {/if}
  {/if}
</main>
