<script lang="ts">
  /** Operator reports with CSV export (OPS-6), on the phone or the web admin. */
  import { goto } from '$app/navigation';
  import ReportTables from '$lib/components/ReportTables.svelte';
  import { t } from '$lib/i18n';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });
</script>

<svelte:head>
  <title>{t('report.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide stack">
  <a class="btn link" href="/">{t('common.back')}</a>
  <h1>{t('report.title')}</h1>
  <ReportTables />
</main>
