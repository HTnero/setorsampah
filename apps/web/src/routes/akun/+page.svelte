<script lang="ts">
  /** Account: name, phone number, mode, sign out and deletion (AUTH-6, AUTH-8, AUTH-11). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { modeName } from '$lib/modes';
  import { forgetAllCodes } from '$lib/codes';
  import { collector, forgetCollector, sync } from '$lib/collector/queue.svelte';
  import { logout, session, signedIn, signedOut, takeNotice } from '$lib/session.svelte';
  import type { Me } from '$lib/types';
  import { disablePush, enablePush, pushState, type PushState } from '$lib/push';

  let name = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  const me = $derived(session.me);

  let push = $state<PushState>('unsupported');

  onMount(() => {
    notice = takeNotice();
    name = session.me?.name ?? '';
    void pushState().then((state) => (push = state));
  });

  async function togglePush(): Promise<void> {
    busy = true;
    error = null;
    try {
      push = push === 'on' ? await disablePush() : await enablePush();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  const guardianText = $derived(
    me?.guardianConsent === 'given'
      ? t('account.guardian_given')
      : me?.guardianConsent === 'withdrawn'
        ? t('account.guardian_withdrawn')
        : t('account.guardian_pending'),
  );

  async function saveName(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = true;
    error = null;
    notice = null;
    try {
      const updated = await api<Me>('PUT', '/v1/me', { name: name.trim() });
      signedIn(updated);
      name = updated.name;
      notice = t('account.saved');
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function signOut(): Promise<void> {
    if (session.me?.mode === 'collector') {
      await sync();
      if (collector.pending + collector.photosPending > 0) {
        error = t('collector.logout_blocked', { n: collector.pending + collector.photosPending });
        return;
      }
      await forgetCollector();
    }
    busy = true;
    await logout();
    forgetAllCodes();
    signedOut(t('account.logged_out'));
    await goto('/masuk', { replaceState: true });
  }
</script>

<svelte:head>
  <title>{t('account.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  {#if me}
    <header class="top">
      <h1>{t('account.title')}</h1>
      <a class="btn link" href="/">{t('common.back')}</a>
    </header>

    {#if notice}
      <p class="banner success" role="status">{notice}</p>
    {/if}

    <form class="card" onsubmit={saveName} novalidate>
      <div class="field">
        <label for="name">{t('account.name_label')}</label>
        <input id="name" type="text" autocomplete="name" maxlength="120" bind:value={name} />
      </div>
      {#if error}
        <p class="banner danger" role="alert">{error}</p>
      {/if}
      <button
        class="btn secondary"
        type="submit"
        disabled={busy || name.trim() === '' || name.trim() === me.name}
      >
        {busy ? t('common.saving') : t('common.save')}
      </button>
    </form>

    <section class="card">
      <dl class="details">
        {#if me.phoneMasked}
          <div>
            <dt>{t('account.phone_label')}</dt>
            <dd class="tabular">{me.phoneMasked}</dd>
          </div>
        {/if}
        <div>
          <dt>{t('account.mode_label')}</dt>
          <dd>{modeName(me.mode)}</dd>
        </div>
        {#if me.isMinor}
          <div>
            <dt>{t('account.guardian_label')}</dt>
            <dd>{guardianText}</dd>
          </div>
        {/if}
      </dl>
      <div class="actions">
        {#if me.phoneMasked}
          <a class="btn secondary" href="/akun/nomor">{t('account.change_phone')}</a>
        {/if}
        {#if me.modes.length > 1}
          <a class="btn secondary" href="/mode">{t('account.change_mode')}</a>
        {/if}
      </div>
    </section>

    <section class="card" aria-labelledby="push-title">
      <h2 id="push-title">{t('push.title')}</h2>
      {#if push === 'unsupported'}
        <p class="small muted">{t('push.unsupported')}</p>
      {:else if push === 'denied'}
        <p class="small muted">{t('push.denied')}</p>
      {:else}
        <p class="small">{push === 'on' ? t('push.on') : t('push.off')}</p>
        <button
          class="btn secondary"
          type="button"
          disabled={busy}
          onclick={() => void togglePush()}
        >
          {push === 'on' ? t('push.disable') : t('push.enable')}
        </button>
      {/if}
    </section>

    <div class="actions">
      <button class="btn secondary" type="button" disabled={busy} onclick={() => void signOut()}>
        {t('account.logout')}
      </button>
      {#if me.mode === 'depositor'}
        <a class="btn link danger-text" href="/akun/hapus">{t('account.delete')}</a>
      {/if}
    </div>
  {/if}
</main>
