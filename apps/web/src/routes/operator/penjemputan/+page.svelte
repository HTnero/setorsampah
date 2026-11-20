<script lang="ts">
  /**
   * Operator: pickups by date with status filters and counts, single and bulk assignment,
   * cancellation with a reason, and the problem list (ASSIGN-1 to ASSIGN-3, OPS-2,
   * OPS-5, DESIGN 10.5). Operators can't confirm weighings.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import StatusChip from '$lib/components/StatusChip.svelte';
  import { api } from '$lib/api';
  import { dayChip, formatKg, windowLabel, type PickupStatus } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t, type MessageKey } from '$lib/i18n';
  import { session } from '$lib/session.svelte';

  type Group = 'unassigned' | 'assigned' | 'under_way' | 'awaiting' | 'closed';
  interface OpsPickup {
    id: string;
    status: PickupStatus;
    window: { id: string; startAt: string; endAt: string };
    late: boolean;
    addressText: string;
    depositorFirstName: string;
    collector: { id: string; name: string } | null;
    estimatedHg: number | null;
    problems: string[];
  }
  interface ListResponse {
    date: string;
    dates: string[];
    counts: Record<Group | 'problems', number>;
    pickups: OpsPickup[];
  }
  interface Alert {
    id: string;
    kind: string;
    pickupId: string | null;
  }

  const GROUPS: Array<{ value: Group; label: MessageKey }> = [
    { value: 'unassigned', label: 'opspickup.unassigned' },
    { value: 'assigned', label: 'opspickup.assigned' },
    { value: 'under_way', label: 'opspickup.under_way' },
    { value: 'awaiting', label: 'opspickup.awaiting' },
    { value: 'closed', label: 'opspickup.closed' },
  ];
  const PROBLEMS: Record<string, MessageKey> = {
    unassigned_soon: 'problem.unassigned_soon',
    never_started: 'problem.never_started',
    running_late: 'problem.running_late',
    code_rejected: 'problem.code_rejected',
    late_code: 'problem.late_code',
    return_waste: 'problem.return_waste',
    price_mismatch: 'problem.price_mismatch',
    payout_overdue: 'problem.payout_overdue',
    payout_not_received: 'problem.payout_not_received',
    handover_missing: 'problem.handover_missing',
  };

  let list = $state<ListResponse | null>(null);
  let group = $state<Group | null>(null);
  let collectors = $state<Array<{ id: string; name: string }>>([]);
  let alerts = $state<Alert[]>([]);
  let selected = $state<string[]>([]);
  let collectorId = $state('');
  let cancelling = $state<string | null>(null);
  let reason = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });

  async function load(date: string | null = list?.date ?? null): Promise<void> {
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (group) params.set('group', group);
    list = await api<ListResponse>('GET', `/v1/ops/pickups?${params.toString()}`);
    alerts = (await api<{ alerts: Alert[] }>('GET', '/v1/ops/alerts')).alerts;
    selected = selected.filter((id) => list?.pickups.some((p) => p.id === id));
  }

  onMount(() => {
    void (async () => {
      try {
        collectors = (
          await api<{ collectors: Array<{ id: string; name: string }> }>(
            'GET',
            '/v1/ops/collectors',
          )
        ).collectors;
        await load(null);
      } catch (err) {
        error = errorText(err);
      }
    })();
  });

  async function run(action: () => Promise<void>): Promise<void> {
    busy = true;
    error = null;
    notice = null;
    try {
      await action();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  function toggle(id: string, on: boolean): void {
    selected = on ? [...new Set([...selected, id])] : selected.filter((s) => s !== id);
  }

  function assign(): void {
    if (!collectorId || selected.length === 0) return;
    void run(async () => {
      const res = await api<{ results: Array<{ result: string }> }>(
        'POST',
        '/v1/ops/pickups/assign',
        {
          pickupIds: selected,
          collectorId,
        },
      );
      notice = t('opspickup.assigned_n', {
        n: res.results.filter((r) => r.result === 'assigned').length,
      });
      selected = [];
      await load();
    });
  }

  function cancel(id: string): void {
    if (reason.trim().length < 3) {
      error = t('schedule.reason_required');
      return;
    }
    void run(async () => {
      const res = await api<{ returnWaste: boolean }>('POST', `/v1/ops/pickups/${id}/cancel`, {
        reason: reason.trim(),
      });
      notice = res.returnWaste ? t('opspickup.cancelled_return') : t('opspickup.cancelled');
      cancelling = null;
      reason = '';
      await load();
    });
  }

  function resolve(alertId: string): void {
    void run(async () => {
      await api('POST', `/v1/ops/alerts/${alertId}/resolve`);
      await load();
    });
  }
</script>

<svelte:head>
  <title>{t('opspickup.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide">
  <header class="top">
    <h1>{t('opspickup.title')}</h1>
    <a class="btn link" href="/">{t('common.back')}</a>
  </header>

  {#if notice}<p class="banner success" role="status">{notice}</p>{/if}
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if alerts.length > 0}
    <section class="card" aria-labelledby="problems-title">
      <h2 id="problems-title">{t('opspickup.problems', { n: alerts.length })}</h2>
      <ul class="list-plain">
        {#each alerts as alert (alert.id)}
          <li class="top">
            <span>{PROBLEMS[alert.kind] ? t(PROBLEMS[alert.kind] as MessageKey) : alert.kind}</span>
            <button class="btn link" type="button" disabled={busy} onclick={() => resolve(alert.id)}
              >{t('opspickup.resolve')}</button
            >
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if list}
    <div class="chips" role="group" aria-label={t('booking.date_label')}>
      {#each list.dates as date (date)}
        <button
          type="button"
          class="day-chip"
          class:selected={date === list.date}
          aria-pressed={date === list.date}
          disabled={busy}
          onclick={() => void run(() => load(date))}>{dayChip(date)}</button
        >
      {/each}
    </div>
    <div class="chips" role="group" aria-label={t('opspickup.filter')}>
      <button
        type="button"
        class="day-chip"
        class:selected={group === null}
        aria-pressed={group === null}
        onclick={() => {
          group = null;
          void run(() => load());
        }}>{t('opspickup.all')}</button
      >
      {#each GROUPS as g (g.value)}
        <button
          type="button"
          class="day-chip"
          class:selected={group === g.value}
          aria-pressed={group === g.value}
          onclick={() => {
            group = g.value;
            void run(() => load());
          }}
        >
          {t(g.label)} ({list.counts[g.value] ?? 0})
        </button>
      {/each}
    </div>

    {#if list.pickups.length === 0}
      <p class="card muted">{t('opspickup.empty')}</p>
    {:else}
      <ul class="list-plain">
        {#each list.pickups as pickup (pickup.id)}
          <li class="card">
            <div class="top">
              <label class="check">
                <input
                  type="checkbox"
                  checked={selected.includes(pickup.id)}
                  disabled={!['requested', 'assigned'].includes(pickup.status)}
                  onchange={(event) => toggle(pickup.id, event.currentTarget.checked)}
                />
                <span class="tabular"
                  ><strong>{windowLabel(pickup.window.startAt, pickup.window.endAt)}</strong></span
                >
              </label>
              <span>
                <StatusChip status={pickup.status} />
                {#if pickup.late}<span class="chip warning">{t('opspickup.late')}</span>{/if}
              </span>
            </div>
            <p>{pickup.addressText} · {pickup.depositorFirstName}</p>
            <p class="small muted">
              ±{formatKg(pickup.estimatedHg ?? 0)} · {pickup.collector
                ? pickup.collector.name
                : t('opspickup.no_collector')}
            </p>
            {#each pickup.problems as problem (problem)}
              <p class="small chip warning">
                {PROBLEMS[problem] ? t(PROBLEMS[problem] as MessageKey) : problem}
              </p>
            {/each}
            {#if !['completed', 'cancelled', 'failed', 'expired'].includes(pickup.status)}
              {#if cancelling === pickup.id}
                <div class="field">
                  <label for="reason-{pickup.id}">{t('schedule.reason_label')}</label>
                  <input id="reason-{pickup.id}" type="text" maxlength="200" bind:value={reason} />
                </div>
                <div class="row-buttons">
                  <button class="btn secondary" type="button" onclick={() => (cancelling = null)}
                    >{t('common.back')}</button
                  >
                  <button
                    class="btn danger"
                    type="button"
                    disabled={busy}
                    onclick={() => cancel(pickup.id)}>{t('opspickup.cancel')}</button
                  >
                </div>
              {:else}
                <button
                  class="btn link danger-text"
                  type="button"
                  onclick={() => (cancelling = pickup.id)}>{t('opspickup.cancel')}</button
                >
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if selected.length > 0}
      <footer class="sticky-footer">
        <div class="field">
          <label for="collector">{t('opspickup.assign_to', { n: selected.length })}</label>
          <select id="collector" bind:value={collectorId}>
            <option value="">—</option>
            {#each collectors as c (c.id)}
              <option value={c.id}>{c.name}</option>
            {/each}
          </select>
        </div>
        <button class="btn" type="button" disabled={busy || !collectorId} onclick={assign}
          >{t('opspickup.assign')}</button
        >
      </footer>
    {/if}
  {:else if !error}
    <p class="loading" role="status">{t('common.loading')}</p>
  {/if}
</main>
