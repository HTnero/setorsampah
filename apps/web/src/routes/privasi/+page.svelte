<script lang="ts">
  /** Privacy notice, in summary (D-2, DESIGN 8.2, 8.3). The full text awaits legal review. */
  import { t } from '$lib/i18n';
  import { LEGAL_VERSION } from '$lib/legal';
</script>

<svelte:head>
  <title>{t('privacy.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header>
    <h1>{t('privacy.title')}</h1>
    <p class="muted small">{t('legal.version', { version: LEGAL_VERSION })}</p>
  </header>
  <section class="card">
    <p>{t('privacy.p1')}</p>
    <p>{t('privacy.p2')}</p>
    <p>{t('privacy.p3')}</p>
    <p>{t('privacy.p4')}</p>
    <p>{t('privacy.p5')}</p>
  </section>
  <p class="banner warning">{t('legal.draft_note')}</p>
</main>
