<script lang="ts">
  /**
   * Operator: approve PIN resets for depositors who still hold a balance here, after
   * checking their name in person (AUTH-5, DESIGN 8.1).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { session } from '$lib/session.svelte';
  import type { PinResetRequest } from '$lib/types';

  const dateFormat = new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Jakarta',
  });

  let requests = $state<PinResetRequest[] | null>(null);
  let checked = $state<Record<string, boolean>>({});
  let busyId = $state<string | null>(null);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });

  onMount(() => {
    void load();
  });

  async function load(): Promise<void> {
    error = null;
    try {
      const result = await api<{ requests: PinResetRequest[] }>('GET', '/v1/ops/pin-resets');
      requests = result.requests;
    } catch (err) {
      error = errorText(err);
    }
  }

  async function approve(request: PinResetRequest): Promise<void> {
    busyId = request.id;
    error = null;
    notice = null;
    try {
      await api('POST', `/v1/ops/pin-resets/${request.id}/approve`, { nameChecked: true });
      requests = (requests ?? []).filter((item) => item.id !== request.id);
      notice = t('opsreset.approved', { name: request.name });
    } catch (err) {
      error = errorText(err);
    } finally {
      busyId = null;
    }
  }
</script>

<svelte:head>
  <title>{t('opsreset.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <h1>{t('opsreset.title')}</h1>
    <a class="btn link" href="/">{t('common.back')}</a>
  </header>
  <p class="muted">{t('opsreset.intro')}</p>

  {#if notice}
    <p class="banner success" role="status">{notice}</p>
  {/if}
  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  {#if requests === null && !error}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if requests && requests.length === 0}
    <p class="card">{t('opsreset.empty')}</p>
  {:else if requests}
    <ul class="list-plain">
      {#each requests as request (request.id)}
        <li class="card">
          <div>
            <strong>{request.name}</strong>
            {#if request.phoneMasked}
              <p class="muted small tabular">{request.phoneMasked}</p>
            {/if}
            <p class="muted small">
              {t('opsreset.requested_at', { date: dateFormat.format(new Date(request.createdAt)) })}
            </p>
          </div>
          <label class="check">
            <input type="checkbox" bind:checked={checked[request.id]} />
            <span>{t('opsreset.name_checked')}</span>
          </label>
          <button
            class="btn"
            type="button"
            disabled={busyId !== null || !checked[request.id]}
            onclick={() => void approve(request)}
          >
            {t('opsreset.approve')}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</main>
