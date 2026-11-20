<script lang="ts">
  /** The bank sampah's disputes and its answer within 2 days (DISP-3). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { DISPUTE_STATUS, type Dispute, type DisputeDetail } from '$lib/disputes';
  import DisputeSubject from '$lib/components/DisputeSubject.svelte';
  import { shortDate } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });

  let disputes = $state<Dispute[] | null>(null);
  let open = $state<DisputeDetail | null>(null);
  let response = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  async function load(): Promise<void> {
    try {
      disputes = (await api<{ disputes: Dispute[] }>('GET', '/v1/ops/disputes')).disputes;
    } catch (err) {
      error = errorText(err);
    }
  }

  async function show(id: string): Promise<void> {
    error = null;
    notice = null;
    try {
      open = await api<DisputeDetail>('GET', `/v1/disputes/${id}`);
      response = open.operatorResponse ?? '';
    } catch (err) {
      error = errorText(err);
    }
  }

  async function respond(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!open) return;
    busy = true;
    error = null;
    try {
      await api('POST', `/v1/ops/disputes/${open.id}/respond`, { response: response.trim() });
      notice = t('opsdispute.sent');
      await show(open.id);
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  const canRespond = $derived(
    open !== null && open.status === 'open' && new Date(open.responseDueAt).getTime() > Date.now(),
  );

  onMount(() => {
    void load();
  });
</script>

<svelte:head>
  <title>{t('opsdispute.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page stack">
  <a class="btn link" href="/">{t('common.back')}</a>
  <h1>{t('opsdispute.title')}</h1>

  {#if notice}<p class="banner success" role="status">{notice}</p>{/if}
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if open}
    <section class="card stack">
      <div class="top">
        <h2>{open.depositor.name}</h2>
        <span class="chip {DISPUTE_STATUS[open.status].tone}"
          >{t(DISPUTE_STATUS[open.status].label)}</span
        >
      </div>
      <p>{open.reason}</p>
      <DisputeSubject dispute={open} />
      {#if open.status === 'decided'}
        <p class="small">
          <strong>{open.decision === 'upheld' ? t('dispute.upheld') : t('dispute.rejected')}</strong
          >
          · {open.decisionReason}
        </p>
      {:else if canRespond}
        <form class="stack" onsubmit={respond}>
          <div class="field">
            <label for="response">{t('opsdispute.response')}</label>
            <textarea id="response" rows="3" maxlength="1000" bind:value={response}></textarea>
            <p class="muted small">
              {t('opsdispute.due', { date: shortDate(open.responseDueAt) })}
            </p>
          </div>
          <button class="btn" type="submit" disabled={busy || response.trim().length < 5}
            >{t('opsdispute.send')}</button
          >
        </form>
      {:else if open.operatorResponse}
        <p class="small"><strong>{t('opsdispute.response')}:</strong> {open.operatorResponse}</p>
      {:else}
        <p class="muted small">{t('opsdispute.closed')}</p>
      {/if}
      <button class="btn secondary" type="button" onclick={() => (open = null)}
        >{t('opspay.close')}</button
      >
    </section>
  {:else if disputes === null}
    {#if !error}<p class="loading" role="status">{t('common.loading')}</p>{/if}
  {:else if disputes.length === 0}
    <p class="muted">{t('opsdispute.empty')}</p>
  {:else}
    <ul class="list-plain">
      {#each disputes as dispute (dispute.id)}
        <li>
          <button class="option" type="button" onclick={() => void show(dispute.id)}>
            <span class="top">
              <strong>{dispute.depositor.name}</strong>
              <span class="chip {DISPUTE_STATUS[dispute.status].tone}"
                >{t(DISPUTE_STATUS[dispute.status].label)}</span
              >
            </span>
            <span class="small">
              {dispute.subject.type === 'pickup'
                ? t('dispute.subject_pickup')
                : t('dispute.subject_payout')}
              · {shortDate(dispute.createdAt)}
            </span>
            {#if dispute.status === 'open' && !dispute.operatorResponse}
              <span class="small">{t('opsdispute.needs_answer')}</span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</main>
