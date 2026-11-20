<script lang="ts">
  /** Web admin landing page. The admin menus (DESIGN 10.2) arrive with phases 3 to 7. */
  import { goto } from '$app/navigation';
  import { t } from '$lib/i18n';
  import { modeName } from '$lib/modes';
  import { logout, session, signedOut } from '$lib/session.svelte';

  let busy = $state(false);

  const me = $derived(session.me);

  $effect(() => {
    if (me && me.mode !== 'admin' && me.mode !== 'operator') {
      void goto('/', { replaceState: true });
    }
  });

  async function signOut(): Promise<void> {
    busy = true;
    await logout();
    signedOut(t('account.logged_out'));
    await goto('/admin/masuk', { replaceState: true });
  }
</script>

<svelte:head>
  <title>{t('admin.dashboard')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide">
  {#if me}
    <header class="top">
      <div>
        <h1>{t('admin.dashboard')}</h1>
        <p class="muted">{t('admin.signed_in_as', { name: me.name, role: modeName(me.mode) })}</p>
      </div>
      <button
        class="btn secondary inline"
        type="button"
        disabled={busy}
        onclick={() => void signOut()}
      >
        {t('account.logout')}
      </button>
    </header>
    <p class="card">{t('admin.menu_note')}</p>
  {/if}
</main>
