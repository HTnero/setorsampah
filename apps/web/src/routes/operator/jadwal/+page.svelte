<script lang="ts">
  /**
   * Timetable and windows (SLOT-1 to SLOT-4): the weekly template of 2-hour windows,
   * then each day's windows with their bookings, capacity and closures.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { dayChip, WEEKDAYS, windowLabel } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { session } from '$lib/session.svelte';

  interface Template {
    weekday: number;
    startTime: string;
    endTime: string;
    capacity: number;
  }
  interface OpsWindow {
    id: string;
    startAt: string;
    endAt: string;
    capacity: number;
    booked: number;
    closed: boolean;
  }
  interface DayView {
    date: string;
    dates: string[];
    dayClosed: boolean;
    dayClosedReason: string | null;
    windows: OpsWindow[];
  }

  let templates = $state<Template[]>([]);
  let day = $state<DayView | null>(null);
  let capacities = $state<Record<string, string>>({});
  let reason = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });

  function endOf(start: string): string {
    const [h, m] = start.split(':').map(Number);
    const total = Math.min((h ?? 0) * 60 + (m ?? 0) + 120, 23 * 60 + 59);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  async function loadDay(date: string | null): Promise<void> {
    day = await api<DayView>('GET', date ? `/v1/ops/windows?date=${date}` : '/v1/ops/windows');
    capacities = Object.fromEntries(day.windows.map((w) => [w.id, String(w.capacity)]));
  }

  onMount(() => {
    void (async () => {
      try {
        const settings = await api<{ templates: Template[] }>('GET', '/v1/ops/settings');
        templates = settings.templates;
        await loadDay(null);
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

  function addRow(): void {
    templates = [...templates, { weekday: 1, startTime: '08:00', endTime: '10:00', capacity: 6 }];
  }

  function removeRow(index: number): void {
    templates = templates.filter((_, i) => i !== index);
  }

  function saveTemplates(event: SubmitEvent): void {
    event.preventDefault();
    void run(async () => {
      const result = await api<{ windowsCreated: number; settings: { templates: Template[] } }>(
        'PUT',
        '/v1/ops/templates',
        {
          templates: templates.map((row) => ({
            weekday: Number(row.weekday),
            startTime: row.startTime,
            endTime: endOf(row.startTime),
            capacity: Number(row.capacity),
          })),
        },
      );
      templates = result.settings.templates;
      notice = t('schedule.saved', { n: result.windowsCreated });
      await loadDay(day?.date ?? null);
    });
  }

  function saveCapacity(windowId: string): void {
    const capacity = Number(capacities[windowId]);
    if (!Number.isInteger(capacity) || capacity < 0) {
      error = t('error.validation_failed');
      return;
    }
    void run(async () => {
      await api('PUT', `/v1/ops/windows/${windowId}`, { capacity });
      notice = t('ops.saved');
      await loadDay(day?.date ?? null);
    });
  }

  function close(windowId: string | null): void {
    if (!day) return;
    if (reason.trim().length < 3) {
      error = t('schedule.reason_required');
      return;
    }
    const date = day.date;
    void run(async () => {
      const result = await api<{ cancelledPickups: number; pickupsUnderWay: number }>(
        'POST',
        '/v1/ops/closures',
        { date, reason: reason.trim(), ...(windowId ? { windowId } : {}) },
      );
      notice = t('schedule.closed', {
        cancelled: result.cancelledPickups,
        underWay: result.pickupsUnderWay,
      });
      reason = '';
      await loadDay(date);
    });
  }
</script>

<svelte:head>
  <title>{t('ops.schedule_title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide">
  <header class="top">
    <h1>{t('ops.schedule_title')}</h1>
    <a class="btn link" href="/">{t('common.back')}</a>
  </header>

  {#if notice}
    <p class="banner success" role="status">{notice}</p>
  {/if}
  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  <form class="card" onsubmit={saveTemplates} novalidate>
    <h2>{t('schedule.template_title')}</h2>
    <p class="muted small">{t('schedule.template_hint')}</p>
    {#each templates as row, index (index)}
      <div class="row-fields">
        <div class="field">
          <label for="weekday-{index}">{t('schedule.weekday')}</label>
          <select id="weekday-{index}" bind:value={row.weekday}>
            {#each WEEKDAYS as weekday (weekday.value)}
              <option value={weekday.value}>{t(weekday.label)}</option>
            {/each}
          </select>
        </div>
        <div class="field">
          <label for="start-{index}">{t('schedule.start')}</label>
          <input id="start-{index}" type="time" step="1800" bind:value={row.startTime} />
          <span class="hint">{t('schedule.until', { time: endOf(row.startTime) })}</span>
        </div>
        <div class="field">
          <label for="capacity-{index}">{t('schedule.capacity')}</label>
          <input id="capacity-{index}" type="number" min="1" max="200" bind:value={row.capacity} />
        </div>
        <button class="btn link danger-text" type="button" onclick={() => removeRow(index)}>
          {t('schedule.remove')}
        </button>
      </div>
    {/each}
    <div class="row-buttons">
      <button class="btn secondary" type="button" onclick={addRow}>{t('schedule.add')}</button>
      <button class="btn" type="submit" disabled={busy}>{t('common.save')}</button>
    </div>
  </form>

  {#if day}
    <section class="card" aria-labelledby="day-title">
      <h2 id="day-title">{t('schedule.windows_title')}</h2>
      <div class="chips" role="group" aria-label={t('booking.date_label')}>
        {#each day.dates as date (date)}
          <button
            type="button"
            class="day-chip"
            class:selected={date === day.date}
            aria-pressed={date === day.date}
            disabled={busy}
            onclick={() => void run(() => loadDay(date))}>{dayChip(date)}</button
          >
        {/each}
      </div>
      {#if day.dayClosed}
        <p class="banner warning" role="status">
          {t('schedule.day_closed', { reason: day.dayClosedReason ?? '' })}
        </p>
      {/if}
      {#if day.windows.length === 0}
        <p class="muted">{t('booking.no_windows')}</p>
      {/if}
      <ul class="list-plain">
        {#each day.windows as w (w.id)}
          <li class="row-fields">
            <div>
              <strong class="tabular">{windowLabel(w.startAt, w.endAt)}</strong>
              <p class="small muted">
                {w.closed
                  ? t('window.closed')
                  : t('schedule.booked', { booked: w.booked, capacity: w.capacity })}
              </p>
            </div>
            {#if !w.closed}
              <div class="field">
                <label for="cap-{w.id}">{t('schedule.capacity')}</label>
                <input
                  id="cap-{w.id}"
                  type="number"
                  min="0"
                  max="200"
                  bind:value={capacities[w.id]}
                />
              </div>
              <button
                class="btn secondary"
                type="button"
                disabled={busy}
                onclick={() => saveCapacity(w.id)}
              >
                {t('common.save')}
              </button>
              <button
                class="btn link danger-text"
                type="button"
                disabled={busy}
                onclick={() => close(w.id)}
              >
                {t('schedule.close_window')}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
      {#if !day.dayClosed}
        <div class="field">
          <label for="reason">{t('schedule.reason_label')}</label>
          <input id="reason" type="text" maxlength="200" bind:value={reason} />
          <span class="hint">{t('schedule.reason_hint')}</span>
        </div>
        <button class="btn danger" type="button" disabled={busy} onclick={() => close(null)}>
          {t('schedule.close_day')}
        </button>
      {/if}
    </section>
  {/if}
</main>
