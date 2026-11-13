<script lang="ts">
  import { onMount } from 'svelte';
  import { t } from '$lib/i18n';

  type ServerState = 'checking' | 'ok' | 'down';

  let server = $state<ServerState>('checking');
  let online = $state(true);

  async function checkServer(): Promise<void> {
    server = 'checking';
    try {
      const res = await fetch('/healthz', { cache: 'no-store' });
      server = res.ok ? 'ok' : 'down';
    } catch {
      server = 'down';
    }
  }

  onMount(() => {
    online = navigator.onLine;
    const goOnline = () => {
      online = true;
      void checkServer();
    };
    const goOffline = () => {
      online = false;
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    void checkServer();
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  });

  const serverText = $derived(
    server === 'ok'
      ? t('home.server_ok')
      : server === 'down'
        ? t('home.server_down')
        : t('home.server_checking'),
  );
</script>

<svelte:head>
  <title>{t('app.name')}</title>
</svelte:head>

{#if !online}
  <div class="banner" role="status">{t('common.offline_banner')}</div>
{/if}

<main>
  <header>
    <img src="/icon.svg" alt="" width="48" height="48" />
    <div>
      <h1>{t('app.name')}</h1>
      <p class="muted">{t('app.tagline')}</p>
    </div>
  </header>

  <section class="card" aria-labelledby="status-title">
    <h2 id="status-title">{t('home.status_title')}</h2>
    <dl>
      <div class="row">
        <dt>{t('home.server_label')}</dt>
        <dd>
          <span class="chip {server}">
            <span aria-hidden="true">{server === 'ok' ? '✓' : server === 'down' ? '!' : '…'}</span>
            {serverText}
          </span>
        </dd>
      </div>
      <div class="row">
        <dt>{t('home.connection_label')}</dt>
        <dd>
          <span class="chip {online ? 'ok' : 'down'}">
            <span aria-hidden="true">{online ? '✓' : '!'}</span>
            {online ? t('common.online') : t('common.offline')}
          </span>
        </dd>
      </div>
    </dl>
  </section>

  <p class="muted note">{t('home.phase_note')}</p>
</main>

<style>
  main {
    max-width: 480px;
    margin: 0 auto;
    padding: var(--space-6) var(--space-4);
  }

  header {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    margin-bottom: var(--space-6);
  }

  .muted {
    color: var(--color-text-muted);
    margin: 0;
  }

  .note {
    margin-top: var(--space-6);
    font-size: var(--font-small);
  }

  .banner {
    background: var(--color-warning-bg);
    color: var(--color-warning);
    padding: var(--space-3) var(--space-4);
    font-size: var(--font-small);
  }

  .card {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    padding: var(--space-4);
  }

  dl {
    margin: 0;
  }

  .row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: var(--touch-min);
    border-top: 1px solid var(--color-border);
  }

  .row:first-child {
    border-top: none;
  }

  dd {
    margin: 0;
  }

  .chip {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
    padding: var(--space-1) var(--space-3);
    border-radius: 999px;
    font-size: var(--font-small);
    font-weight: 600;
    background: var(--color-info-bg);
    color: var(--color-info);
  }

  .chip.ok {
    background: var(--color-success-bg);
    color: var(--color-success);
  }

  .chip.down {
    background: var(--color-danger-bg);
    color: var(--color-danger);
  }
</style>
