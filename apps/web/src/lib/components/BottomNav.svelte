<script lang="ts">
  /** Depositor tabs (DESIGN 10.2). Saldo joins them with the balance screens in phase 5. */
  import { page } from '$app/state';
  import { t, type MessageKey } from '$lib/i18n';

  const TABS: Array<{ href: string; label: MessageKey }> = [
    { href: '/', label: 'nav.home' },
    { href: '/setor', label: 'nav.book' },
    { href: '/riwayat', label: 'nav.history' },
    { href: '/akun', label: 'nav.account' },
  ];

  function active(href: string): boolean {
    const path = page.url.pathname;
    return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
  }
</script>

<nav class="bottom-nav" aria-label={t('nav.label')}>
  {#each TABS as tab (tab.href)}
    <a
      href={tab.href}
      class:active={active(tab.href)}
      aria-current={active(tab.href) ? 'page' : undefined}>{t(tab.label)}</a
    >
  {/each}
</nav>

<style>
  .bottom-nav {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    background: var(--color-surface);
    border-top: 1px solid var(--color-border);
    z-index: 1000;
  }

  .bottom-nav a {
    min-height: 56px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--color-text-muted);
    text-decoration: none;
    font-size: var(--font-small);
    font-weight: 600;
  }

  .bottom-nav a.active {
    color: var(--color-brand);
    box-shadow: inset 0 3px 0 var(--color-brand);
  }
</style>
