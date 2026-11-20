<script lang="ts">
  /**
   * Hub handover in operator mode (PRD 4.6, HAND-2 to HAND-4): the received weight per
   * category, variance in kg and percent as it is typed, a note above 5%, and the
   * variance report. Recording a handover never changes a balance (HAND-5).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { formatKg, parseKg } from '$lib/booking';
  import { clockTime, errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { formatVariance, shortDate, variance, type Handover } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });

  interface ReportLine {
    handoverId: string;
    completedAt: string;
    collectorName: string;
    note: string | null;
    name: string;
    expectedHg: number;
    receivedHg: number;
    varianceHg: number;
    variancePercent: number | null;
  }

  let handovers = $state<Handover[] | null>(null);
  let report = $state<ReportLine[]>([]);
  let open = $state<Handover | null>(null);
  let received = $state<Record<string, string>>({});
  let note = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  async function load(): Promise<void> {
    try {
      const [list, varianceReport] = await Promise.all([
        api<{ handovers: Handover[] }>('GET', '/v1/ops/handovers'),
        api<{ lines: ReportLine[] }>('GET', '/v1/ops/handovers/variance'),
      ]);
      handovers = list.handovers;
      report = varianceReport.lines;
    } catch (err) {
      error = errorText(err);
    }
  }

  function start(handover: Handover): void {
    open = handover;
    received = Object.fromEntries(handover.lines.map((l) => [l.categoryId, '']));
    note = '';
    error = null;
    notice = null;
  }

  const rows = $derived(
    (open?.lines ?? []).map((line) => {
      const hg = parseKg(received[line.categoryId] ?? '');
      return { line, hg, v: hg === null ? null : variance(line.expectedHg, hg) };
    }),
  );
  const complete = $derived(rows.length > 0 && rows.every((r) => r.hg !== null));
  const noteNeeded = $derived(rows.some((r) => r.v?.needsNote));

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!open || !complete) return;
    if (noteNeeded && note.trim() === '') {
      error = t('handover.note_required');
      return;
    }
    busy = true;
    error = null;
    try {
      await api('POST', `/v1/ops/handovers/${open.id}/receive`, {
        lines: rows.map((r) => ({ categoryId: r.line.categoryId, receivedHg: r.hg ?? 0 })),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      notice = t('opshand.saved', { name: open.collector.name });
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
  <title>{t('opshand.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page stack">
  <a class="btn link" href="/">{t('common.back')}</a>
  <h1>{t('opshand.title')}</h1>

  {#if notice}<p class="banner success" role="status">{notice}</p>{/if}
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if open}
    <form class="card stack" onsubmit={submit}>
      <h2>{open.collector.name}</h2>
      <p class="muted small">
        {t('opshand.pickups', { n: open.pickups.filter((p) => !p.returned).length })}
      </p>
      {#if open.pickups.some((p) => p.returned)}
        <p class="banner warning small">
          {t('opshand.returned', { n: open.pickups.filter((p) => p.returned).length })}
        </p>
      {/if}
      <p class="small">{t('opshand.weigh_hint')}</p>
      {#each rows as row (row.line.categoryId)}
        <div class="field">
          <label for="hg-{row.line.categoryId}">
            {row.line.name} · {t('opshand.expected', { kg: formatKg(row.line.expectedHg) })}
          </label>
          <input
            id="hg-{row.line.categoryId}"
            type="text"
            inputmode="decimal"
            placeholder="0,0"
            bind:value={received[row.line.categoryId]}
          />
          {#if row.v}
            <p class="small tabular" class:warning-text={row.v.needsNote}>
              {t('opshand.variance', { value: formatVariance(row.v.hg, row.v.percent) })}
              {#if row.v.needsNote}· {t('opshand.above_threshold')}{/if}
            </p>
          {:else if (received[row.line.categoryId] ?? '') !== ''}
            <p class="small" role="alert">{t('collector.weight_invalid')}</p>
          {/if}
        </div>
      {/each}
      <div class="field">
        <label for="note">{noteNeeded ? t('opshand.note_required') : t('opshand.note')}</label>
        <textarea id="note" rows="2" maxlength="500" bind:value={note}></textarea>
      </div>
      <p class="muted small">{t('opshand.no_balance_change')}</p>
      <button class="btn" type="submit" disabled={busy || !complete}>{t('opshand.save')}</button>
      <button class="btn secondary" type="button" onclick={() => (open = null)}
        >{t('common.back')}</button
      >
    </form>
  {:else}
    {#if handovers === null}
      {#if !error}<p class="loading" role="status">{t('common.loading')}</p>{/if}
    {:else}
      {@const waiting = handovers.filter((h) => h.status === 'open')}
      {@const done = handovers.filter((h) => h.status === 'received')}
      <section class="stack" aria-labelledby="waiting-title">
        <h2 id="waiting-title">{t('opshand.waiting', { n: waiting.length })}</h2>
        {#if waiting.length === 0}
          <p class="muted">{t('opshand.none_waiting')}</p>
        {/if}
        <ul class="list-plain">
          {#each waiting as handover (handover.id)}
            <li>
              <button class="option" type="button" onclick={() => start(handover)}>
                <strong>{handover.collector.name}</strong>
                <span class="small">
                  {handover.lines.map((l) => `${l.name} ${formatKg(l.expectedHg)}`).join(' · ')}
                </span>
                <span class="muted small">{clockTime(handover.createdAt)}</span>
              </button>
            </li>
          {/each}
        </ul>
      </section>

      {#if done.length > 0}
        <section class="stack" aria-labelledby="done-title">
          <h2 id="done-title">{t('opshand.recent')}</h2>
          <ul class="list-plain">
            {#each done as handover (handover.id)}
              <li class="card">
                <div class="top">
                  <strong>{handover.collector.name}</strong>
                  <span class="muted small"
                    >{handover.completedAt ? shortDate(handover.completedAt) : ''}</span
                  >
                </div>
                {#each handover.lines as line (line.categoryId)}
                  <p class="small tabular">
                    {line.name}: {formatKg(line.receivedHg ?? 0)} / {formatKg(line.expectedHg)}
                    · {formatVariance(line.varianceHg ?? 0, line.variancePercent)}
                  </p>
                {/each}
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {/if}

    <section class="stack" aria-labelledby="report-title">
      <h2 id="report-title">{t('opshand.report')}</h2>
      <p class="muted small">{t('opshand.report_hint')}</p>
      {#if report.length === 0}
        <p class="muted">{t('opshand.report_empty')}</p>
      {:else}
        <ul class="list-plain">
          {#each report as line (`${line.handoverId}-${line.name}`)}
            <li class="card">
              <div class="top">
                <strong>{line.collectorName}</strong>
                <span class="muted small">{shortDate(line.completedAt)}</span>
              </div>
              <p class="small tabular">
                {line.name}: {formatKg(line.receivedHg)} / {formatKg(line.expectedHg)} ·
                {formatVariance(line.varianceHg, line.variancePercent)}
              </p>
              {#if line.note}<p class="small">{line.note}</p>{/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</main>

<style>
  .warning-text {
    color: var(--color-warning);
  }
</style>
