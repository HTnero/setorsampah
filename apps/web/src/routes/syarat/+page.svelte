<script lang="ts">
  /** Terms of use, in summary (D-2). The full text awaits legal review (PRD open question 1). */
  import { t } from '$lib/i18n';
  import { LEGAL_VERSION } from '$lib/legal';
</script>

<svelte:head>
  <title>{t('terms.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header>
    <h1>{t('terms.title')}</h1>
    <p class="muted small">{t('legal.version', { version: LEGAL_VERSION })}</p>
  </header>
  <section class="card">
    <p>{t('terms.p1')}</p>
    <p>{t('terms.p2')}</p>
    <p>{t('terms.p3')}</p>
    <p>{t('terms.p4')}</p>
    <p>{t('terms.p5')}</p>
  </section>
  <p class="banner warning">{t('legal.draft_note')}</p>
</main>
