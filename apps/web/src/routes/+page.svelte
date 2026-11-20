<script lang="ts">
  /**
   * Home for each PWA mode. Booking, balance and the collector's list arrive in phases
   * 3 to 5; for now home shows who is signed in and what comes next.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { t } from '$lib/i18n';
  import { modeName } from '$lib/modes';
  import { firstName } from '$lib/nav';
  import { session, takeNotice } from '$lib/session.svelte';

  let notice = $state<string | null>(null);

  const me = $derived(session.me);

  onMount(() => {
    notice = takeNotice();
  });

  $effect(() => {
    if (me?.mode === 'admin') void goto('/admin', { replaceState: true });
  });
</script>

<svelte:head>
  <title>{t('app.name')}</title>
</svelte:head>

<main class="page">
  {#if me}
    <header class="top">
      <div>
        <h1>{t('home.greeting', { name: firstName(me.name) })}</h1>
        <p class="muted small">{t('home.mode_label', { mode: modeName(me.mode) })}</p>
      </div>
      <a class="btn secondary inline" href="/akun">{t('home.account')}</a>
    </header>

    {#if notice}
      <p class="banner success" role="status">{notice}</p>
    {/if}

    {#if me.mode === 'depositor'}
      {#if me.status === 'pending_guardian_consent'}
        <p class="banner warning" role="status">{t('home.guardian_pending')}</p>
      {/if}
      <section class="card" aria-labelledby="next-title">
        <h2 id="next-title">{t('home.next_title')}</h2>
        <p>{t('home.next_address')}</p>
        <span class="chip warning">{t('common.coming_soon')}</span>
      </section>
    {:else if me.mode === 'collector'}
      <section class="card">
        <p>{t('home.collector_note')}</p>
      </section>
    {:else if me.mode === 'operator'}
      <a class="option" href="/operator/reset-pin">
        <strong>{t('home.operator_pin_resets')}</strong>
        <span class="muted">{t('opsreset.intro')}</span>
      </a>
    {/if}
  {/if}
</main>
