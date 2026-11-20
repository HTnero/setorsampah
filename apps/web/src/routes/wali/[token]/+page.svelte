<script lang="ts">
  /**
   * Guardian consent for a minor (AUTH-10, D-2), opened from the WhatsApp link. The
   * guardian proves the number is theirs with an OTP, then consents.
   */
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import CodeField from '$lib/components/CodeField.svelte';
  import ResendCode from '$lib/components/ResendCode.svelte';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import type { GuardianInvite, OtpChallenge } from '$lib/types';

  type View = 'loading' | 'invalid' | 'intro' | 'code' | 'done' | 'answered';

  let view = $state<View>('loading');
  let invite = $state<GuardianInvite | null>(null);
  let challenge = $state<OtpChallenge | null>(null);
  let code = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  const token = $derived(page.params.token ?? '');
  const childName = $derived(invite?.depositorFirstName ?? '');

  onMount(() => {
    void load();
  });

  async function load(): Promise<void> {
    try {
      invite = await api<GuardianInvite>('GET', `/v1/guardian/${encodeURIComponent(token)}`);
      view = invite.status === 'pending' ? 'intro' : 'answered';
    } catch (err) {
      error = errorText(err);
      view = 'invalid';
    }
  }

  async function sendCode(): Promise<void> {
    busy = true;
    error = null;
    try {
      challenge = await api<OtpChallenge>('POST', `/v1/guardian/${encodeURIComponent(token)}/otp`);
      code = '';
      view = 'code';
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function consent(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!challenge || code.length !== 6) return;
    busy = true;
    error = null;
    try {
      await api('POST', `/v1/guardian/${encodeURIComponent(token)}/consent`, {
        challengeId: challenge.challengeId,
        code,
      });
      view = 'done';
    } catch (err) {
      error = errorText(err);
      code = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('guardian.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header>
    <h1>{t('guardian.title')}</h1>
  </header>

  {#if view === 'loading'}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if view === 'invalid'}
    <p class="banner danger" role="alert">{error}</p>
  {:else if view === 'answered'}
    <p class="banner" role="status">{t('auth.guardian_already_answered')}</p>
  {:else if view === 'done'}
    <p class="banner success" role="status">{t('guardian.done', { name: childName })}</p>
  {:else if invite}
    <section class="card">
      <p><strong>{t('guardian.intro', { name: childName })}</strong></p>
      <p>{t('guardian.what')}</p>
      <p>{t('guardian.data', { name: childName })}</p>
      <p class="muted small">{t('guardian.withdraw')}</p>
      <a class="small" href="/privasi" target="_blank" rel="noopener">
        {t('guardian.read_privacy')}
      </a>
    </section>

    {#if view === 'intro'}
      {#if error}
        <p class="banner danger" role="alert">{error}</p>
      {/if}
      <button class="btn" type="button" disabled={busy} onclick={() => void sendCode()}>
        {busy
          ? t('common.sending')
          : t('guardian.send_code', { phone: invite.guardianPhoneMasked })}
      </button>
      <p class="muted small">{t('guardian.ignore')}</p>
    {:else if challenge}
      <form class="stack" onsubmit={consent} novalidate>
        <p class="muted">{t('guardian.code_intro', { phone: invite.guardianPhoneMasked })}</p>
        <CodeField bind:value={code} label={t('otp.code_label')} disabled={busy} focus />
        {#if error}
          <p class="banner danger" role="alert">{error}</p>
        {/if}
        <button class="btn" type="submit" disabled={busy || code.length !== 6}>
          {t('guardian.consent')}
        </button>
      </form>
      <ResendCode resendAfter={challenge.resendAfter} {busy} onResend={() => void sendCode()} />
    {/if}
  {/if}
</main>
