<script lang="ts">
  /** The audit log (ADM-5): who changed what, when, with the values before and after. */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { clockTime, errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { shortDate } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'admin') void goto('/admin', { replaceState: true });
  });

  interface Entry {
    id: number;
    actor: { id: string | null; name: string | null; role: string };
    action: string;
    target: { type: string; id: string };
    before: unknown;
    after: unknown;
    at: string;
  }

  let entries = $state<Entry[]>([]);
  let nextBefore = $state<number | null>(null);
  let action = $state('');
  let targetId = $state('');
  let loading = $state(false);
  let error = $state<string | null>(null);

  async function load(before: number | null): Promise<void> {
    loading = true;
    error = null;
    const params = new URLSearchParams();
    if (action.trim()) params.set('action', action.trim());
    if (targetId.trim()) params.set('targetId', targetId.trim());
    if (before) params.set('before', String(before));
    try {
      const res = await api<{ entries: Entry[]; nextBefore: number | null }>(
        'GET',
        `/v1/admin/audit?${params.toString()}`,
      );
      entries = before ? [...entries, ...res.entries] : res.entries;
      nextBefore = res.nextBefore;
    } catch (err) {
      error = errorText(err);
    } finally {
      loading = false;
    }
  }

  const show = (value: unknown) =>
    value === null || value === undefined ? '—' : JSON.stringify(value);

  onMount(() => {
    void load(null);
  });
</script>

<svelte:head>
  <title>{t('adminaudit.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide stack">
  <header class="top">
    <h1>{t('adminaudit.title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>

  <form
    class="row-fields"
    onsubmit={(event) => {
      event.preventDefault();
      void load(null);
    }}
  >
    <div class="field">
      <label for="action">{t('adminaudit.action')}</label>
      <input id="action" type="text" placeholder="payout." bind:value={action} />
    </div>
    <div class="field">
      <label for="target">{t('adminaudit.target')}</label>
      <input id="target" type="text" bind:value={targetId} />
    </div>
    <button class="btn inline" type="submit">{t('adminuser.find')}</button>
  </form>

  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  <ul class="list-plain">
    {#each entries as entry (entry.id)}
      <li class="card small">
        <div class="top">
          <strong>{entry.action}</strong>
          <span class="muted">{shortDate(entry.at)} {clockTime(entry.at)}</span>
        </div>
        <p>
          {entry.actor.name ?? entry.actor.role} ({entry.actor.role}) · {entry.target.type}
          <span class="tabular">{entry.target.id}</span>
        </p>
        <p class="audit-values">{t('adminaudit.before')}: {show(entry.before)}</p>
        <p class="audit-values">{t('adminaudit.after')}: {show(entry.after)}</p>
      </li>
    {/each}
  </ul>

  {#if loading}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if nextBefore}
    <button class="btn secondary" type="button" onclick={() => void load(nextBefore)}
      >{t('history.more')}</button
    >
  {:else if entries.length === 0 && !error}
    <p class="muted">{t('adminaudit.empty')}</p>
  {/if}
</main>

<style>
  .audit-values {
    font-family: ui-monospace, monospace;
    word-break: break-all;
    margin: 0;
  }
</style>
