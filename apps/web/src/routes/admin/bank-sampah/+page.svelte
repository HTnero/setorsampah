<script lang="ts">
  /** Platform admin: every bank sampah (ADM-1). */
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';

  interface Bank {
    id: string;
    name: string;
    status: string;
    tz: string;
    hubAddress: string | null;
  }

  let banks = $state<Bank[] | null>(null);
  let error = $state<string | null>(null);

  onMount(() => {
    void (async () => {
      try {
        banks = (await api<{ bankSampah: Bank[] }>('GET', '/v1/admin/bank-sampah')).bankSampah;
      } catch (err) {
        error = errorText(err);
      }
    })();
  });
</script>

<svelte:head>
  <title>{t('adminbank.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide">
  <header class="top">
    <h1>{t('adminbank.title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>
  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}
  <a class="btn inline" href="/admin/bank-sampah/baru">{t('adminbank.add')}</a>
  {#if banks}
    {#if banks.length === 0}
      <p class="card muted">{t('adminbank.empty')}</p>
    {/if}
    <ul class="list-plain">
      {#each banks as bank (bank.id)}
        <li>
          <a class="option" href="/admin/bank-sampah/{bank.id}">
            <span class="top">
              <strong>{bank.name}</strong>
              <span class="chip {bank.status === 'active' ? 'success' : 'warning'}">
                {bank.status === 'active' ? t('adminbank.active') : t('adminbank.suspended')}
              </span>
            </span>
            <span class="muted small">{bank.hubAddress ?? ''}</span>
          </a>
        </li>
      {/each}
    </ul>
  {:else if !error}
    <p class="loading" role="status">{t('common.loading')}</p>
  {/if}
</main>
