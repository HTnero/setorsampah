<script lang="ts">
  /**
   * The dispute queue (ADM-4, DISP-4, DISP-5): oldest first with the 5-working-day
   * target, everything recorded about the subject, and the decision with its reason and,
   * for a pickup, the adjustment (D-4).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { formatRupiah } from '$lib/booking';
  import DisputeSubject from '$lib/components/DisputeSubject.svelte';
  import { DISPUTE_STATUS, type Dispute, type DisputeDetail } from '$lib/disputes';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { parseSignedRupiah, shortDate } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'admin') void goto('/admin', { replaceState: true });
  });

  const TABS = ['open', 'decided'] as const;
  let tab = $state<'open' | 'decided'>('open');
  let disputes = $state<Dispute[] | null>(null);
  let open = $state<DisputeDetail | null>(null);
  let decision = $state<'upheld' | 'rejected'>('upheld');
  let reason = $state('');
  let adjustmentText = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  const adjustment = $derived(
    adjustmentText.trim() === '' ? null : parseSignedRupiah(adjustmentText),
  );

  async function load(): Promise<void> {
    try {
      disputes = (await api<{ disputes: Dispute[] }>('GET', `/v1/admin/disputes?status=${tab}`))
        .disputes;
    } catch (err) {
      error = errorText(err);
    }
  }

  async function show(id: string): Promise<void> {
    error = null;
    notice = null;
    try {
      open = await api<DisputeDetail>('GET', `/v1/disputes/${id}`);
      decision = 'upheld';
      reason = '';
      adjustmentText = '';
    } catch (err) {
      error = errorText(err);
    }
  }

  async function decide(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!open) return;
    if (adjustmentText.trim() !== '' && adjustment === null) {
      error = t('admindispute.adjustment_invalid');
      return;
    }
    busy = true;
    error = null;
    try {
      await api('POST', `/v1/admin/disputes/${open.id}/decide`, {
        decision,
        reason: reason.trim(),
        ...(open.subject.type === 'pickup' && decision === 'upheld' && adjustment
          ? { adjustment }
          : {}),
      });
      notice = t('admindispute.decided');
      open = null;
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    void load();
  });
</script>

<svelte:head>
  <title>{t('admindispute.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide stack">
  <header class="top">
    <h1>{t('admindispute.title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>

  {#if notice}<p class="banner success" role="status">{notice}</p>{/if}
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if open}
    <section class="card stack">
      <div class="top">
        <h2>{open.depositor.name} · {open.bankSampah.name}</h2>
        <span class="chip {DISPUTE_STATUS[open.status].tone}"
          >{t(DISPUTE_STATUS[open.status].label)}</span
        >
      </div>
      <p class="small muted">
        {open.subject.type === 'pickup' ? t('dispute.subject_pickup') : t('dispute.subject_payout')}
        · {t('admindispute.opened', { date: shortDate(open.createdAt) })}
        · {t('admindispute.due', { date: open.resolutionDue })}
      </p>
      <p><strong>{t('dispute.reason')}:</strong> {open.reason}</p>
      <p class="small">
        <strong>{t('opsdispute.response')}:</strong>
        {open.operatorResponse ?? t('admindispute.no_response')}
      </p>
      <DisputeSubject dispute={open} />

      {#if open.status === 'open'}
        <form class="stack" onsubmit={decide}>
          <fieldset class="field">
            <legend class="label">{t('admindispute.decision')}</legend>
            <label class="check">
              <input type="radio" name="decision" value="upheld" bind:group={decision} />
              <span>{t('dispute.upheld')}</span>
            </label>
            <label class="check">
              <input type="radio" name="decision" value="rejected" bind:group={decision} />
              <span>{t('dispute.rejected')}</span>
            </label>
          </fieldset>
          {#if decision === 'upheld'}
            {#if open.subject.type === 'pickup'}
              <div class="field">
                <label for="adjustment">{t('admindispute.adjustment')}</label>
                <input
                  id="adjustment"
                  type="text"
                  inputmode="numeric"
                  bind:value={adjustmentText}
                />
                <p class="muted small">{t('admindispute.adjustment_hint')}</p>
                {#if adjustment !== null}
                  <p class="small tabular">
                    {adjustment > 0 ? '+' : ''}{formatRupiah(adjustment)}
                  </p>
                {/if}
              </div>
            {:else}
              <p class="small">{t('admindispute.payout_upheld')}</p>
            {/if}
          {:else if open.subject.type === 'payout'}
            <p class="small">{t('admindispute.payout_rejected')}</p>
          {/if}
          <div class="field">
            <label for="reason">{t('admindispute.reason')}</label>
            <textarea id="reason" rows="3" maxlength="1000" bind:value={reason}></textarea>
          </div>
          <button class="btn" type="submit" disabled={busy || reason.trim().length < 5}
            >{t('admindispute.save')}</button
          >
        </form>
      {:else}
        <p>
          <strong>{open.decision === 'upheld' ? t('dispute.upheld') : t('dispute.rejected')}</strong
          >
          · {open.decisionReason}
          {#if open.adjustmentAmount}· {formatRupiah(open.adjustmentAmount)}{/if}
        </p>
      {/if}
      <button class="btn secondary" type="button" onclick={() => (open = null)}
        >{t('opspay.close')}</button
      >
    </section>
  {:else}
    <div class="chips" role="group" aria-label={t('admindispute.title')}>
      {#each TABS as value (value)}
        <button
          type="button"
          class="day-chip"
          class:selected={tab === value}
          aria-pressed={tab === value}
          onclick={() => {
            tab = value;
            disputes = null;
            void load();
          }}>{t(DISPUTE_STATUS[value].label)}</button
        >
      {/each}
    </div>
    {#if disputes === null}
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
                {#if dispute.overdue}<span class="chip danger">{t('admindispute.overdue')}</span
                  >{/if}
              </span>
              <span class="small">
                {dispute.bankSampah.name} ·
                {dispute.subject.type === 'pickup'
                  ? t('dispute.subject_pickup')
                  : t('dispute.subject_payout')}
                · {shortDate(dispute.createdAt)}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</main>
