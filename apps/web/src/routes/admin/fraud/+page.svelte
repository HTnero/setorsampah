<script lang="ts">
  /** Fraud flags (ADM-6, D-13), scanned hourly: review, then dismiss or confirm. */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t, type MessageKey } from '$lib/i18n';
  import { shortDate } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'admin') void goto('/admin', { replaceState: true });
  });

  interface Flag {
    id: string;
    kind: string;
    subject: { type: string; id: string; name: string };
    bankSampahName: string | null;
    evidence: Record<string, unknown>;
    status: string;
    createdAt: string;
  }

  const KINDS: Record<string, MessageKey> = {
    shared_identity: 'adminfraud.shared_identity',
    self_confirmation: 'adminfraud.self_confirmation',
    rejected_codes: 'adminfraud.rejected_codes',
    expired_pickups: 'adminfraud.expired_pickups',
    price_mismatch: 'adminfraud.price_mismatch',
  };
  const TABS = ['open', 'confirmed', 'dismissed'] as const;
  const TAB_LABEL: Record<(typeof TABS)[number], MessageKey> = {
    open: 'adminfraud.open',
    confirmed: 'adminfraud.confirmed',
    dismissed: 'adminfraud.dismissed',
  };

  let tab = $state<(typeof TABS)[number]>('open');
  let flags = $state<Flag[] | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function load(): Promise<void> {
    try {
      flags = (await api<{ flags: Flag[] }>('GET', `/v1/admin/fraud-flags?status=${tab}`)).flags;
    } catch (err) {
      error = errorText(err);
    }
  }

  async function review(id: string, status: 'dismissed' | 'confirmed'): Promise<void> {
    busy = true;
    error = null;
    try {
      await api('POST', `/v1/admin/fraud-flags/${id}/review`, { status });
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  function evidence(flag: Flag): string {
    const count = flag.evidence.count;
    if (typeof count === 'number') return t('adminfraud.count', { n: count });
    if (flag.evidence.via === 'phone') return t('adminfraud.via_phone');
    if (flag.evidence.via === 'device') return t('adminfraud.via_device');
    return '';
  }

  onMount(() => {
    void load();
  });
</script>

<svelte:head>
  <title>{t('adminfraud.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide stack">
  <header class="top">
    <h1>{t('adminfraud.title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  <div class="chips" role="group" aria-label={t('adminfraud.title')}>
    {#each TABS as value (value)}
      <button
        type="button"
        class="day-chip"
        class:selected={tab === value}
        aria-pressed={tab === value}
        onclick={() => {
          tab = value;
          flags = null;
          void load();
        }}>{t(TAB_LABEL[value])}</button
      >
    {/each}
  </div>

  {#if flags === null}
    {#if !error}<p class="loading" role="status">{t('common.loading')}</p>{/if}
  {:else if flags.length === 0}
    <p class="muted">{t('adminfraud.empty')}</p>
  {:else}
    <ul class="list-plain">
      {#each flags as flag (flag.id)}
        <li class="card stack">
          <div class="top">
            <strong>{KINDS[flag.kind] ? t(KINDS[flag.kind]!) : flag.kind}</strong>
            <span class="muted small">{shortDate(flag.createdAt)}</span>
          </div>
          <p class="small">
            {flag.subject.name} ({flag.subject.type}){flag.bankSampahName
              ? ` · ${flag.bankSampahName}`
              : ''}{evidence(flag) ? ` · ${evidence(flag)}` : ''}
          </p>
          {#if flag.status === 'open'}
            <div class="row-buttons">
              <button
                class="btn danger"
                type="button"
                disabled={busy}
                onclick={() => void review(flag.id, 'confirmed')}>{t('adminfraud.confirm')}</button
              >
              <button
                class="btn secondary"
                type="button"
                disabled={busy}
                onclick={() => void review(flag.id, 'dismissed')}>{t('adminfraud.dismiss')}</button
              >
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</main>
