<script lang="ts">
  /** Web admin home (DESIGN 10.2). */
  import { goto } from '$app/navigation';
  import { forgetAllCodes } from '$lib/codes';
  import { t, type MessageKey } from '$lib/i18n';
  import { modeName } from '$lib/modes';
  import { logout, session, signedOut } from '$lib/session.svelte';

  let busy = $state(false);

  const me = $derived(session.me);

  const LINKS: Array<{ href: string; title: MessageKey; hint: MessageKey; admin: boolean }> = [
    { href: '/admin/bank-sampah', title: 'adminbank.title', hint: 'adminbank.hint', admin: true },
    { href: '/admin/kategori', title: 'admincat.title', hint: 'admincat.hint', admin: true },
    { href: '/admin/pengguna', title: 'adminuser.title', hint: 'adminuser.hint', admin: true },
    {
      href: '/admin/sengketa',
      title: 'admindispute.title',
      hint: 'admindispute.hint',
      admin: true,
    },
    { href: '/admin/pencairan', title: 'adminpay.title', hint: 'adminpay.hint', admin: true },
    { href: '/admin/fraud', title: 'adminfraud.title', hint: 'adminfraud.hint', admin: true },
    { href: '/admin/audit', title: 'adminaudit.title', hint: 'adminaudit.hint', admin: true },
    { href: '/admin/laporan', title: 'report.admin_title', hint: 'report.admin_hint', admin: true },
    { href: '/operator/laporan', title: 'report.title', hint: 'report.hint', admin: false },
    {
      href: '/operator/penjemputan',
      title: 'opspickup.title',
      hint: 'opspickup.hint',
      admin: false,
    },
    {
      href: '/operator/pengaturan',
      title: 'ops.settings_title',
      hint: 'ops.settings_hint',
      admin: false,
    },
    {
      href: '/operator/jadwal',
      title: 'ops.schedule_title',
      hint: 'ops.schedule_hint',
      admin: false,
    },
    { href: '/operator/reset-pin', title: 'opsreset.title', hint: 'opsreset.intro', admin: false },
  ];

  const links = $derived(LINKS.filter((link) => link.admin === (me?.mode === 'admin')));

  $effect(() => {
    if (me && me.mode !== 'admin' && me.mode !== 'operator') {
      void goto('/', { replaceState: true });
    }
  });

  async function signOut(): Promise<void> {
    busy = true;
    await logout();
    forgetAllCodes();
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
    <ul class="list-plain">
      {#each links as link (link.href)}
        <li>
          <a class="option" href={link.href}>
            <strong>{t(link.title)}</strong>
            <span class="muted">{t(link.hint)}</span>
          </a>
        </li>
      {/each}
    </ul>
    <p class="muted small">{t('admin.menu_note')}</p>
  {/if}
</main>
