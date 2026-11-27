<script lang="ts">
  /** Sign in or sign up, step 1: the phone number (AUTH-1, PRD 4.1). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { normalizePhone } from '@setorsampah/shared';
  import { focusOnMount } from '$lib/actions';
  import { api, ApiError } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { homeFor, safeReturnPath } from '$lib/nav';
  import { session, signInFlow, takeNotice } from '$lib/session.svelte';
  import type { OtpChallenge } from '$lib/types';

  let phoneInput = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  onMount(() => {
    notice = takeNotice();
    const back = safeReturnPath(page.url.searchParams.get('lanjut'));
    signInFlow.returnTo = back;
    if (back && !notice) notice = t('login.session_expired');
    phoneInput = signInFlow.phone ? `0${signInFlow.phone.slice(3)}` : '';
  });

  // Someone already signed in has nothing to do here.
  $effect(() => {
    if (session.me) void goto(homeFor(session.me.mode), { replaceState: true });
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    error = null;
    const phone = normalizePhone(phoneInput);
    if (!phone) {
      error = t('login.phone_invalid');
      return;
    }
    busy = true;
    try {
      signInFlow.challenge = await api<OtpChallenge>('POST', '/v1/auth/otp', { phone });
      signInFlow.phone = phone;
      signInFlow.proof = null;
      await goto('/masuk/kode');
    } catch (err) {
      // A code was sent to this number a moment ago: carry on with that one.
      if (
        err instanceof ApiError &&
        err.code === 'OTP_RESEND_TOO_SOON' &&
        signInFlow.challenge &&
        signInFlow.phone === phone
      ) {
        await goto('/masuk/kode');
        return;
      }
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('login.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <div>
      <h1>{t('login.title')}</h1>
      <p class="muted">{t('login.intro')}</p>
    </div>
    <img src="/icon.svg" alt="" width="48" height="48" />
  </header>

  {#if notice}
    <p class="banner" role="status">{notice}</p>
  {/if}

  <form class="stack" onsubmit={submit} novalidate>
    <div class="field">
      <label for="phone">{t('login.phone_label')}</label>
      <input
        id="phone"
        type="tel"
        inputmode="tel"
        autocomplete="tel"
        placeholder={t('login.phone_hint')}
        aria-describedby="phone-hint"
        bind:value={phoneInput}
        use:focusOnMount
      />
      <span id="phone-hint" class="hint">{t('login.phone_hint')}</span>
    </div>

    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}

    <div class="actions">
      <button class="btn" type="submit" disabled={busy || phoneInput.trim() === ''}>
        {busy ? t('common.sending') : t('login.send_code')}
      </button>
    </div>
  </form>

  <p class="small link-row"><a href="/admin/masuk">{t('login.staff_link')}</a></p>
</main>
