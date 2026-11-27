<script lang="ts">
  /**
   * Web admin sign-in (AUTH-7): email and password for operators, plus an authenticator
   * code for platform admins. The code field appears when the server asks for it.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { focusOnMount } from '$lib/actions';
  import { api, ApiError } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { afterStaffSignIn } from '$lib/nav';
  import { signedIn, takeNotice } from '$lib/session.svelte';
  import type { SignedIn } from '$lib/types';

  let email = $state('');
  let password = $state('');
  let totp = $state('');
  let needsTotp = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  onMount(() => {
    notice = takeNotice();
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      const result = await api<SignedIn>('POST', '/v1/auth/staff-login', {
        email: email.trim(),
        password,
        ...(needsTotp ? { totp: totp.replace(/\D/g, '') } : {}),
      });
      signedIn(result.me);
      await goto(afterStaffSignIn(page.url.searchParams.get('lanjut')), { replaceState: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TOTP_REQUIRED') {
        needsTotp = true;
      }
      error = errorText(err);
      totp = '';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('admin.login_title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <div>
      <h1>{t('admin.login_title')}</h1>
      <p class="muted">{t('admin.login_intro')}</p>
    </div>
    <img src="/icon.svg" alt="" width="48" height="48" />
  </header>

  {#if notice}
    <p class="banner" role="status">{notice}</p>
  {/if}

  <form class="stack" onsubmit={submit} novalidate>
    <div class="field">
      <label for="email">{t('admin.email_label')}</label>
      <input id="email" type="email" autocomplete="username" bind:value={email} use:focusOnMount />
    </div>
    <div class="field">
      <label for="password">{t('admin.password_label')}</label>
      <input id="password" type="password" autocomplete="current-password" bind:value={password} />
    </div>
    {#if needsTotp}
      <div class="field">
        <label for="totp">{t('admin.totp_label')}</label>
        <input
          id="totp"
          class="code-input"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="6"
          bind:value={totp}
          use:focusOnMount
        />
      </div>
    {/if}

    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}

    <button
      class="btn"
      type="submit"
      disabled={busy || email.trim() === '' || password === '' || (needsTotp && totp.length < 6)}
    >
      {busy ? t('common.loading') : t('admin.login')}
    </button>
  </form>

  <p class="small link-row"><a href="/masuk">{t('admin.phone_link')}</a></p>
</main>
