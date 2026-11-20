<script lang="ts">
  /**
   * Registration for a new number (PRD 4.1): name, date of birth, separate consents for
   * the terms and for data processing (D-2), a guardian for minors (AUTH-10), then the PIN.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { isMinor, localDate, normalizePhone } from '@setorsampah/shared';
  import PinSetup from '$lib/components/PinSetup.svelte';
  import { focusOnMount } from '$lib/actions';
  import { api, ApiError } from '$lib/api';
  import { errorText, isProofExpired } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { session, signedIn, signInFlow } from '$lib/session.svelte';
  import type { SignedIn } from '$lib/types';

  const today = localDate(new Date(), 'Asia/Jakarta');

  let step = $state<'details' | 'pin'>('details');
  let name = $state('');
  let dateOfBirth = $state('');
  let guardianName = $state('');
  let guardianPhone = $state('');
  let acceptTerms = $state(false);
  let acceptPrivacy = $state(false);
  let busy = $state(false);
  let detailsError = $state<string | null>(null);
  let pinError = $state<string | null>(null);
  let accountExists = $state(false);
  let expired = $state(false);

  onMount(() => {
    if (!signInFlow.proof) void goto('/masuk', { replaceState: true });
  });

  const validDate = $derived(/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) && dateOfBirth <= today);
  const minor = $derived(validDate && isMinor(dateOfBirth, today));
  const guardianPhoneNormalized = $derived(normalizePhone(guardianPhone));
  const detailsComplete = $derived(
    name.trim() !== '' &&
      validDate &&
      acceptTerms &&
      acceptPrivacy &&
      (!minor || (guardianName.trim() !== '' && guardianPhoneNormalized !== null)),
  );

  function next(event: SubmitEvent): void {
    event.preventDefault();
    detailsError = null;
    if (!validDate) {
      detailsError = t('auth.date_of_birth_invalid');
      return;
    }
    if (minor && guardianPhone.trim() !== '' && !guardianPhoneNormalized) {
      detailsError = t('login.phone_invalid');
      return;
    }
    if (minor && guardianPhoneNormalized === signInFlow.phone) {
      detailsError = t('auth.guardian_phone_same');
      return;
    }
    if (!detailsComplete) {
      detailsError = t('error.validation_failed');
      return;
    }
    step = 'pin';
  }

  async function register(pin: string): Promise<void> {
    busy = true;
    pinError = null;
    try {
      const result = await api<SignedIn>('POST', '/v1/auth/register', {
        proof: signInFlow.proof,
        name: name.trim(),
        dateOfBirth,
        acceptTerms: true,
        acceptPrivacy: true,
        pin,
        ...(minor ? { guardian: { name: guardianName.trim(), phone: guardianPhone } } : {}),
      });
      signedIn(result.me);
      session.notice = t('home.welcome');
      await goto('/', { replaceState: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PIN_WEAK') {
        pinError = errorText(err);
        return;
      }
      detailsError = errorText(err);
      accountExists = err instanceof ApiError && err.code === 'ACCOUNT_EXISTS';
      expired = isProofExpired(err);
      step = 'details';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('register.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header>
    <p class="step">{t('common.step', { n: step === 'details' ? 1 : 2, total: 2 })}</p>
    <h1>{step === 'details' ? t('register.details_title') : t('pin.create_title')}</h1>
  </header>

  {#if step === 'details'}
    <form class="stack" onsubmit={next} novalidate>
      <div class="field">
        <label for="name">{t('register.name_label')}</label>
        <input
          id="name"
          type="text"
          autocomplete="name"
          maxlength="120"
          bind:value={name}
          use:focusOnMount
        />
      </div>

      <div class="field">
        <label for="dob">{t('register.dob_label')}</label>
        <input id="dob" type="date" max={today} autocomplete="bday" bind:value={dateOfBirth} />
      </div>

      {#if minor}
        <section class="card" aria-labelledby="guardian-title">
          <h2 id="guardian-title">{t('register.guardian_title')}</h2>
          <p class="muted small">{t('register.guardian_intro')}</p>
          <div class="field">
            <label for="guardian-name">{t('register.guardian_name_label')}</label>
            <input id="guardian-name" type="text" maxlength="120" bind:value={guardianName} />
          </div>
          <div class="field">
            <label for="guardian-phone">{t('register.guardian_phone_label')}</label>
            <input
              id="guardian-phone"
              type="tel"
              inputmode="tel"
              placeholder={t('login.phone_hint')}
              bind:value={guardianPhone}
            />
          </div>
        </section>
      {/if}

      <div class="stack">
        <div>
          <label class="check">
            <input type="checkbox" bind:checked={acceptTerms} />
            <span>{t('register.accept_terms')}</span>
          </label>
          <a class="small" href="/syarat" target="_blank" rel="noopener">
            {t('register.read_terms')}
          </a>
        </div>
        <div>
          <label class="check">
            <input type="checkbox" bind:checked={acceptPrivacy} />
            <span>{t('register.accept_privacy')}</span>
          </label>
          <a class="small" href="/privasi" target="_blank" rel="noopener">
            {t('register.read_privacy')}
          </a>
        </div>
      </div>

      {#if detailsError}
        <p class="banner danger" role="alert">{detailsError}</p>
      {/if}

      <div class="actions">
        {#if expired}
          <a class="btn" href="/masuk">{t('otp.resend')}</a>
        {:else if accountExists}
          <a class="btn" href="/masuk">{t('login.title')}</a>
        {:else}
          <button class="btn" type="submit">{t('common.next')}</button>
        {/if}
      </div>
    </form>
  {:else}
    <p class="muted small">{t('pin.create_hint')}</p>
    <PinSetup {busy} error={pinError} onDone={(pin) => void register(pin)} />
    <button class="btn secondary" type="button" disabled={busy} onclick={() => (step = 'details')}>
      {t('common.back')}
    </button>
  {/if}
</main>
