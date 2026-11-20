<script lang="ts">
  /**
   * Booking in three steps (DESIGN 10.5): the waste with estimated weights, a date and
   * window, then a review. Estimates are labelled as such; the final price is set at
   * weighing (PRICE-4).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api, ApiError, deviceId, uuid4 } from '$lib/api';
  import { compressPhoto, uploadPhoto } from '$lib/photo';
  import {
    dayChip,
    estimate,
    formatKg,
    formatRupiah,
    WINDOW_STATE,
    windowLabel,
    type AddressResponse,
    type Pickup,
    type PriceBank,
    type PricesResponse,
    type WindowsResponse,
  } from '$lib/booking';
  import { rememberCode } from '$lib/codes';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { session } from '$lib/session.svelte';

  const STEP_HG = 5; // 0,5 kg per tap

  let step = $state<1 | 2 | 3>(1);
  let loading = $state(true);
  let bank = $state<PriceBank | null>(null);
  let addressText = $state('');
  let weights = $state<Record<string, number>>({});
  let schedule = $state<WindowsResponse | null>(null);
  let date = $state<string | null>(null);
  let windowId = $state<string | null>(null);
  let note = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let bookingKey = $state(uuid4());
  let photos = $state<Array<{ clientId: string; blob: Blob }>>([]);

  async function addPhoto(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file && photos.length < 3)
      photos = [...photos, { clientId: uuid4(), blob: await compressPhoto(file) }];
  }

  const guardianPending = $derived(session.me?.status === 'pending_guardian_consent');

  onMount(() => {
    void (async () => {
      try {
        const address = await api<AddressResponse>('GET', '/v1/me/address');
        if (!address.address) {
          await goto('/alamat?lanjut=%2Fsetor', { replaceState: true });
          return;
        }
        addressText = address.address.text;
        const prices = await api<PricesResponse>('GET', '/v1/prices');
        bank = prices.banks[0] ?? null;
      } catch (err) {
        error = errorText(err);
      } finally {
        loading = false;
      }
    })();
  });

  const chosen = $derived(
    (bank?.categories ?? [])
      .filter((category) => (weights[category.id] ?? 0) > 0)
      .map((category) => ({ ...category, hg: weights[category.id] ?? 0 })),
  );
  const totalHg = $derived(chosen.reduce((sum, item) => sum + item.hg, 0));
  const gross = $derived(chosen.reduce((sum, item) => sum + estimate(item.hg, item.pricePerKg), 0));
  const fee = $derived(schedule?.bankSampah.pickupFee ?? bank?.pickupFee ?? 0);
  const minimumHg = $derived(bank?.minWeightHg ?? 30);
  const selectedWindow = $derived(schedule?.windows.find((w) => w.id === windowId) ?? null);

  function change(categoryId: string, delta: number): void {
    const next = Math.max(0, Math.min(5000, (weights[categoryId] ?? 0) + delta));
    weights = { ...weights, [categoryId]: next };
  }

  async function loadWindows(forDate: string | null): Promise<void> {
    busy = true;
    error = null;
    try {
      schedule = await api<WindowsResponse>(
        'GET',
        forDate ? `/v1/windows?date=${forDate}` : '/v1/windows',
      );
      date = schedule.date;
      if (!schedule.windows.some((w) => w.id === windowId && w.state === 'open')) windowId = null;
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function toSchedule(): Promise<void> {
    step = 2;
    await loadWindows(date);
  }

  async function submit(): Promise<void> {
    if (!windowId) return;
    busy = true;
    error = null;
    try {
      const pickup = await api<Pickup>(
        'POST',
        '/v1/pickups',
        {
          windowId,
          items: chosen.map((item) => ({ categoryId: item.id, estimatedHg: item.hg })),
          note: note.trim() || undefined,
          photoClientIds: photos.map((p) => p.clientId),
        },
        { idempotencyKey: bookingKey },
      );
      if (pickup.code) rememberCode(pickup.id, pickup.code);
      for (const photo of photos) await uploadPhoto(photo.clientId, photo.blob, deviceId());
      await goto(`/penjemputan/${pickup.id}?baru=1`, { replaceState: true });
    } catch (err) {
      // A new attempt after a refusal is a new request.
      bookingKey = uuid4();
      if (
        err instanceof ApiError &&
        ['WINDOW_FULL', 'WINDOW_CLOSED', 'WINDOW_BOOKING_CLOSED'].includes(err.code)
      ) {
        notice = t('booking.window_gone');
        step = 2;
        await loadWindows(date);
        return;
      }
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('booking.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page has-footer">
  <header>
    <p class="step">{t('common.step', { n: step, total: 3 })}</p>
    <h1>
      {step === 1
        ? t('booking.step_items')
        : step === 2
          ? t('booking.step_schedule')
          : t('booking.step_review')}
    </h1>
  </header>

  {#if loading}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if guardianPending}
    <p class="banner warning" role="status">{t('home.guardian_pending')}</p>
  {:else if !bank}
    <section class="card">
      <h2>{t('address.outside_title')}</h2>
      <p>{t('address.outside_body')}</p>
      <a class="btn secondary" href="/alamat">{t('address.title')}</a>
    </section>
  {:else}
    {#if notice}
      <p class="banner warning" role="status">{notice}</p>
    {/if}

    {#if step === 1}
      <p class="muted small">{t('booking.items_intro', { name: bank.name })}</p>
      <ul class="list-plain">
        {#each bank.categories as category (category.id)}
          <li class="card">
            <div class="top">
              <div>
                <strong>{category.name}</strong>
                <p class="muted small tabular">
                  {t('prices.per_kg', { price: formatRupiah(category.pricePerKg) })}
                </p>
              </div>
              <div class="stepper">
                <button
                  class="btn secondary inline"
                  type="button"
                  aria-label={t('booking.less', { name: category.name })}
                  disabled={(weights[category.id] ?? 0) === 0}
                  onclick={() => change(category.id, -STEP_HG)}>−</button
                >
                <span class="tabular" aria-live="polite">{formatKg(weights[category.id] ?? 0)}</span
                >
                <button
                  class="btn secondary inline"
                  type="button"
                  aria-label={t('booking.more', { name: category.name })}
                  onclick={() => change(category.id, STEP_HG)}>+</button
                >
              </div>
            </div>
            {#if category.guidance}
              <p class="muted small">{category.guidance}</p>
            {/if}
          </li>
        {/each}
      </ul>
    {:else if step === 2 && schedule}
      {#if schedule.fromNextNearest}
        <p class="banner" role="status">
          {t('booking.next_nearest', { name: schedule.bankSampah.name })}
        </p>
      {/if}
      <div class="chips" role="group" aria-label={t('booking.date_label')}>
        {#each schedule.dates as day (day)}
          <button
            type="button"
            class="day-chip"
            class:selected={day === date}
            aria-pressed={day === date}
            disabled={busy}
            onclick={() => void loadWindows(day)}>{dayChip(day)}</button
          >
        {/each}
      </div>
      {#if schedule.windows.length === 0}
        <p class="card muted">{t('booking.no_windows')}</p>
      {:else}
        <ul class="list-plain">
          {#each schedule.windows as w (w.id)}
            <li>
              <button
                type="button"
                class="option"
                class:selected={w.id === windowId}
                aria-pressed={w.id === windowId}
                disabled={w.state !== 'open'}
                onclick={() => (windowId = w.id)}
              >
                <strong class="tabular">{windowLabel(w.startAt, w.endAt)}</strong>
                <span class="muted">{t(WINDOW_STATE[w.state])}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {:else if step === 3 && selectedWindow && schedule}
      <section class="card">
        <dl class="details">
          <div>
            <dt>{t('booking.when')}</dt>
            <dd class="tabular">{windowLabel(selectedWindow.startAt, selectedWindow.endAt)}</dd>
          </div>
          <div>
            <dt>{t('booking.where')}</dt>
            <dd>{addressText}</dd>
          </div>
          <div>
            <dt>{t('booking.bank')}</dt>
            <dd>{schedule.bankSampah.name}</dd>
          </div>
          {#each chosen as item (item.id)}
            <div>
              <dt>{item.name}</dt>
              <dd class="tabular">{formatKg(item.hg)}</dd>
            </div>
          {/each}
        </dl>
      </section>
      <div class="field">
        <label for="note">{t('booking.note_label')}</label>
        <textarea id="note" maxlength="200" rows="3" bind:value={note}></textarea>
        <span class="hint">{t('booking.note_hint', { n: 200 - note.length })}</span>
      </div>
      <div class="field">
        <label for="booking-photo">{t('booking.photos_label', { n: photos.length })}</label>
        <input
          id="booking-photo"
          type="file"
          accept="image/*"
          disabled={photos.length >= 3}
          onchange={addPhoto}
        />
        <span class="hint">{t('booking.photos_hint')}</span>
      </div>
    {/if}

    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}

    <footer class="sticky-footer">
      <dl class="details small">
        <div>
          <dt>{t('booking.estimate_gross')}</dt>
          <dd class="tabular">{formatRupiah(gross)}</dd>
        </div>
        <div>
          <dt>{t('booking.fee')}</dt>
          <dd class="tabular">−{formatRupiah(Math.min(fee, gross))}</dd>
        </div>
        <div>
          <dt><strong>{t('booking.estimate_net')}</strong></dt>
          <dd class="tabular"><strong>{formatRupiah(Math.max(gross - fee, 0))}</strong></dd>
        </div>
      </dl>
      <p class="muted small">{t('booking.estimate_note')}</p>
      {#if step === 1}
        {#if totalHg < minimumHg}
          <p class="small">
            {t('booking.minimum', { kg: formatKg(minimumHg), total: formatKg(totalHg) })}
          </p>
        {/if}
        <button
          class="btn"
          type="button"
          disabled={totalHg < minimumHg}
          onclick={() => void toSchedule()}
        >
          {t('common.next')}
        </button>
      {:else if step === 2}
        <div class="row-buttons">
          <button class="btn secondary" type="button" onclick={() => (step = 1)}
            >{t('common.back')}</button
          >
          <button class="btn" type="button" disabled={!windowId} onclick={() => (step = 3)}
            >{t('common.next')}</button
          >
        </div>
      {:else}
        <div class="row-buttons">
          <button class="btn secondary" type="button" disabled={busy} onclick={() => (step = 2)}
            >{t('common.back')}</button
          >
          <button class="btn" type="button" disabled={busy} onclick={() => void submit()}>
            {busy ? t('common.sending') : t('booking.submit')}
          </button>
        </div>
      {/if}
    </footer>
  {/if}
</main>
