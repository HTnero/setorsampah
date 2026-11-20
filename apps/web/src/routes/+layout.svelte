<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import '../app.css';
  import BottomNav from '$lib/components/BottomNav.svelte';
  import { t } from '$lib/i18n';
  import { isPublicPath, loginPathFor } from '$lib/nav';
  import { loadSession, session } from '$lib/session.svelte';

  let { children }: { children: Snippet } = $props();

  let online = $state(true);

  const isPublic = $derived(isPublicPath(page.url.pathname));

  /** Depositor pages with the bottom tabs (DESIGN 10.2). */
  const DEPOSITOR_TABS = ['/', '/setor', '/saldo', '/riwayat', '/akun', '/harga', '/alamat'];
  const showNav = $derived(
    session.me?.mode === 'depositor' &&
      (DEPOSITOR_TABS.includes(page.url.pathname) ||
        page.url.pathname.startsWith('/penjemputan/') ||
        page.url.pathname.startsWith('/saldo/')),
  );

  onMount(() => {
    online = navigator.onLine;
    const goOnline = () => {
      online = true;
    };
    const goOffline = () => {
      online = false;
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    void loadSession();
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  });

  // A page that needs a session sends a signed-out person to sign in, and back here
  // afterwards (DESIGN 10.7, session expired). After a deliberate sign-out (which leaves
  // a notice) the page itself moves on.
  $effect(() => {
    if (session.checked && !session.me && !isPublic && !session.notice) {
      void goto(loginPathFor(page.url.pathname + page.url.search), { replaceState: true });
    }
  });
</script>

{#if !online}
  <div class="offline-banner" role="status">{t('common.offline_banner')}</div>
{/if}

{#if isPublic || session.me}
  <div class:has-nav={showNav}>
    {@render children()}
  </div>
  {#if showNav}
    <BottomNav />
  {/if}
{:else}
  <p class="loading" role="status">{t('common.loading')}</p>
{/if}
