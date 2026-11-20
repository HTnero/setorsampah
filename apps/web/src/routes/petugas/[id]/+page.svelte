<script lang="ts">
  /**
   * Collector: one pickup (COLL-2 to COLL-4, WEIGH-5 to WEIGH-7). One main action that
   * follows the status (Mulai, Tiba, Timbang), the map and WhatsApp links, failure, and
   * after the weighing: the depositor confirms on their phone, or reads out the code.
   */
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import StatusChip from '$lib/components/StatusChip.svelte';
  import SyncPill from '$lib/components/SyncPill.svelte';
  import { formatKg, formatRupiah, windowLabel } from '$lib/booking';
  import { boot, collector, enqueue, newClientId, refresh } from '$lib/collector/queue.svelte';
  import { t, type MessageKey } from '$lib/i18n';
  import { compressPhoto } from '$lib/photo';

  const NOT_PRESENT_WAIT_MS = 10 * 60_000;
  const REASONS: Array<{ value: string; label: MessageKey }> = [
    { value: 'not_present', label: 'fail.not_present' },
    { value: 'not_found', label: 'fail.not_found' },
    { value: 'not_sorted', label: 'fail.not_sorted' },
    { value: 'not_accepted', label: 'fail.not_accepted' },
    { value: 'other', label: 'fail.other' },
  ];

  let failing = $state(false);
  let reason = $state('not_found');
  let failNote = $state('');
  let failPhoto = $state<Blob | null>(null);
  let code = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let now = $state(Date.now());

  const id = $derived(page.params.id ?? '');
  const pickup = $derived(collector.pickups.find((p) => p.id === id) ?? null);
  const notice = $derived(collector.notices[id] ?? null);
  const waitLeft = $derived(
    pickup?.arrivedAt
      ? Math.max(0, new Date(pickup.arrivedAt).getTime() + NOT_PRESENT_WAIT_MS - now)
      : NOT_PRESENT_WAIT_MS,
  );
  const needsPhoto = $derived(reason === 'not_present' || reason === 'not_found');
  const waText = $derived(
    pickup?.depositorPhone ? `https://wa.me/${pickup.depositorPhone.replace(/^\+/, '')}` : null,
  );

  onMount(() => {
    void boot();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  async function act(type: 'start' | 'arrived'): Promise<void> {
    busy = true;
    await enqueue(type, id);
    busy = false;
  }

  async function choosePhoto(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = event.currentTarget.files?.[0];
    if (file) failPhoto = await compressPhoto(file);
  }

  async function fail(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    error = null;
    if (reason === 'other' && failNote.trim() === '') {
      error = t('collect.note_required');
      return;
    }
    if (needsPhoto && !failPhoto) {
      error = t('collect.failure_photo_required');
      return;
    }
    if (reason === 'not_present' && waitLeft > 0) {
      error = t('collect.wait_before_not_present');
      return;
    }
    busy = true;
    const photos = failPhoto ? [{ clientId: newClientId(), blob: failPhoto }] : [];
    await enqueue(
      'fail',
      id,
      { reason, note: failNote.trim() || undefined, photoClientIds: photos.map((p) => p.clientId) },
      photos,
    );
    failing = false;
    busy = false;
  }

  async function sendCode(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!/^\d{4}$/.test(code)) return;
    busy = true;
    await enqueue('enter_code', id, { code, mode: navigator.onLine ? 'online' : 'offline' });
    code = '';
    busy = false;
  }

  function minutes(ms: number): string {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
</script>

<svelte:head>
  <title>{t('collector.pickup')} · {t('app.name')}</title>
</svelte:head>

<SyncPill />
<main class="page">
  <header class="top">
    <h1>{t('collector.pickup')}</h1>
    <a class="btn link" href="/petugas">{t('collector.today')}</a>
  </header>

  {#if notice}
    <p class="banner" role="status">{notice}</p>
  {/if}

  {#if !pickup}
    {#if collector.loaded}
      <p class="card">{t('collector.not_on_list')}</p>
      <button class="btn secondary" type="button" onclick={() => void refresh()}
        >{t('common.retry')}</button
      >
    {:else}
      <p class="loading" role="status">{t('common.loading')}</p>
    {/if}
  {:else}
    <section class="card">
      <div class="top">
        <StatusChip status={pickup.status} />
        {#if pickup.awaitingVerification}<span class="chip warning"
            >{t('collector.awaiting_verification')}</span
          >{/if}
      </div>
      <strong class="tabular">{windowLabel(pickup.window.startAt, pickup.window.endAt)}</strong>
      <p>{pickup.address.text}</p>
      {#if pickup.address.landmark}<p class="muted">{pickup.address.landmark}</p>{/if}
      <p class="small">{t('collector.depositor', { name: pickup.depositorFirstName })}</p>
      {#if pickup.note}<p class="small muted">{t('pickup.note', { note: pickup.note })}</p>{/if}
      <div class="row-buttons">
        <a
          class="btn secondary"
          href="https://www.google.com/maps/search/?api=1&query={pickup.address.lat},{pickup.address
            .lng}"
          target="_blank"
          rel="noopener">{t('collector.open_map')}</a
        >
        {#if waText}
          <a class="btn secondary" href={waText} target="_blank" rel="noopener">WhatsApp</a>
        {/if}
      </div>
      <dl class="details small">
        {#each pickup.items as item (item.categoryId)}
          <div>
            <dt>{item.name}</dt>
            <dd class="tabular">
              {item.actualHg !== null
                ? formatKg(item.actualHg)
                : `±${formatKg(item.estimatedHg ?? 0)}`}
              {#if item.subtotal !== null}· {formatRupiah(item.subtotal)}{/if}
            </dd>
          </div>
        {/each}
      </dl>
    </section>

    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}

    {#if pickup.status === 'assigned'}
      <button class="btn" type="button" disabled={busy} onclick={() => void act('start')}
        >{t('collector.start')}</button
      >
    {:else if pickup.status === 'en_route'}
      <button class="btn" type="button" disabled={busy} onclick={() => void act('arrived')}
        >{t('collector.arrived')}</button
      >
    {:else if pickup.status === 'arrived'}
      <a class="btn" href="/petugas/{pickup.id}/timbang">{t('collector.weigh')}</a>
      {#if pickup.attempt === 2}<p class="banner warning">{t('collector.reweigh')}</p>{/if}
    {:else if pickup.status === 'awaiting_confirmation'}
      <section class="card" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{t('collector.confirm_title')}</h2>
        <dl class="details">
          <div>
            <dt>{t('confirm.total')}</dt>
            <dd class="tabular">{formatRupiah(pickup.gross ?? 0)}</dd>
          </div>
          <div>
            <dt>{t('booking.fee')}</dt>
            <dd class="tabular">−{formatRupiah(Math.min(pickup.fee, pickup.gross ?? 0))}</dd>
          </div>
          <div>
            <dt><strong>{t('pickup.net')}</strong></dt>
            <dd class="tabular"><strong>{formatRupiah(pickup.net ?? 0)}</strong></dd>
          </div>
        </dl>
        {#if pickup.net === 0}<p class="banner warning">{t('confirm.net_zero')}</p>{/if}
        <p>{t('collector.confirm_on_phone')}</p>
        {#if pickup.awaitingVerification}
          <p class="banner warning" role="status">{t('collector.code_waiting')}</p>
        {:else if pickup.codeLocked}
          <p class="banner danger" role="status">{t('collector.notice_code_locked')}</p>
        {:else}
          <form class="stack" onsubmit={sendCode} novalidate>
            <div class="field">
              <label for="code">{t('collector.code_label', { n: pickup.codeAttemptsLeft })}</label>
              <input
                id="code"
                class="code-input"
                type="text"
                inputmode="numeric"
                maxlength="4"
                autocomplete="off"
                bind:value={code}
              />
            </div>
            <button class="btn secondary" type="submit" disabled={busy || !/^\d{4}$/.test(code)}
              >{t('collector.code_submit')}</button
            >
          </form>
        {/if}
      </section>
    {/if}

    {#if ['assigned', 'en_route', 'arrived'].includes(pickup.status)}
      {#if failing}
        <form class="card" onsubmit={fail} novalidate>
          <h2>{t('fail.title')}</h2>
          <fieldset class="field">
            <legend class="label">{t('fail.reason')}</legend>
            {#each REASONS as option (option.value)}
              <label class="check">
                <input type="radio" name="reason" value={option.value} bind:group={reason} />
                <span>{t(option.label)}</span>
              </label>
            {/each}
          </fieldset>
          {#if reason === 'not_present' && waitLeft > 0}
            <p class="banner warning">{t('fail.wait', { time: minutes(waitLeft) })}</p>
          {/if}
          <div class="field">
            <label for="fail-note">{t('fail.note')}</label>
            <textarea id="fail-note" rows="2" maxlength="300" bind:value={failNote}></textarea>
          </div>
          {#if needsPhoto}
            <div class="field">
              <label for="fail-photo">{t('fail.photo')}</label>
              <input
                id="fail-photo"
                type="file"
                accept="image/*"
                capture="environment"
                onchange={choosePhoto}
              />
              {#if failPhoto}<span class="hint">{t('collector.photo_ready')}</span>{/if}
            </div>
          {/if}
          <div class="row-buttons">
            <button class="btn secondary" type="button" onclick={() => (failing = false)}
              >{t('common.back')}</button
            >
            <button class="btn danger" type="submit" disabled={busy}>{t('fail.submit')}</button>
          </div>
        </form>
      {:else}
        <button class="btn link danger-text" type="button" onclick={() => (failing = true)}
          >{t('fail.title')}</button
        >
      {/if}
    {/if}
  {/if}
</main>
