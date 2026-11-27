<script lang="ts">
  /** Sign in or sign up, step 2: the code sent by WhatsApp or SMS (AUTH-1, AUTH-2). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import CodeField from '$lib/components/CodeField.svelte';
  import ResendCode from '$lib/components/ResendCode.svelte';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { afterPhoneSignIn } from '$lib/nav';
  import { signedIn, signInFlow } from '$lib/session.svelte';
  import type { OtpChallenge, OtpVerifyResult } from '$lib/types';

  let code = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  const challenge = $derived(signInFlow.challenge);

  onMount(() => {
    if (!signInFlow.challenge) void goto('/masuk', { replaceState: true });
  });

  async function verify(): Promise<void> {
    if (!challenge || code.length !== 6 || busy) return;
    busy = true;
    error = null;
    notice = null;
    try {
      const result = await api<OtpVerifyResult>('POST', '/v1/auth/otp/verify', {
        challengeId: challenge.challengeId,
        code,
      });
      if (result.next === 'done') {
        signedIn(result.me);
        await goto(afterPhoneSignIn(result.me, signInFlow.returnTo), { replaceState: true });
        return;
      }
      signInFlow.proof = result.proof;
      const next = {
        register: '/daftar',
        pin: '/masuk/pin',
        set_pin: '/masuk/pin-baru',
      }[result.next];
      await goto(next, { replaceState: true });
    } catch (err) {
      error = errorText(err);
      code = '';
    } finally {
      busy = false;
    }
  }

  async function resend(channel?: 'sms'): Promise<void> {
    busy = true;
    error = null;
    notice = null;
    try {
      signInFlow.challenge = await api<OtpChallenge>('POST', '/v1/auth/otp', {
        phone: signInFlow.phone,
        ...(channel ? { channel } : {}),
      });
      code = '';
      notice = t('otp.resent');
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void verify();
  }
</script>

<svelte:head>
  <title>{t('otp.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  {#if challenge}
    <header>
      <h1>{t('otp.title')}</h1>
      <p class="muted">
        {challenge.channel === 'sms'
          ? t('otp.sent_sms', { phone: challenge.phoneMasked ?? '' })
          : t('otp.sent_whatsapp', { phone: challenge.phoneMasked ?? '' })}
        {t('otp.expires_note')}
      </p>
    </header>

    {#if notice}
      <p class="banner success" role="status">{notice}</p>
    {/if}

    <form class="stack" onsubmit={submit} novalidate>
      <CodeField
        bind:value={code}
        label={t('otp.code_label')}
        disabled={busy}
        focus
        onComplete={() => void verify()}
      />

      {#if error}
        <p class="banner danger" role="alert">{error}</p>
      {/if}

      <div class="actions">
        <button class="btn" type="submit" disabled={busy || code.length !== 6}>
          {busy ? t('common.loading') : t('common.next')}
        </button>
      </div>
    </form>

    <ResendCode
      resendAfter={challenge.resendAfter}
      {busy}
      allowSms={challenge.channel === 'whatsapp'}
      onResend={(channel) => void resend(channel)}
    />

    <p class="small link-row"><a href="/masuk">{t('otp.change_number')}</a></p>
  {/if}
</main>
