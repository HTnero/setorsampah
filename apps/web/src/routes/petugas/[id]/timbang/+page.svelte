<script lang="ts">
  /**
   * Collector: weighing (WEIGH-1 to WEIGH-4, PRICE-9). One row per category, a photo of
   * the scale, and the money breakdown exactly as the depositor will see it. Works
   * offline with the cached prices (D-14).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import SyncPill from '$lib/components/SyncPill.svelte';
  import { estimate, formatKg, formatRupiah, parseKg } from '$lib/booking';
  import { boot, collector, enqueue, newClientId, priceOn } from '$lib/collector/queue.svelte';
  import { t } from '$lib/i18n';
  import { compressPhoto } from '$lib/photo';

  let rows = $state<Array<{ categoryId: string; weight: string }>>([]);
  let adding = $state('');
  let photo = $state<{ clientId: string; blob: Blob; url: string } | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let started = $state(false);

  const id = $derived(page.params.id ?? '');
  const pickup = $derived(collector.pickups.find((p) => p.id === id) ?? null);
  const at = new Date();

  $effect(() => {
    if (started || !pickup) return;
    started = true;
    rows = pickup.items.map((item) => ({ categoryId: item.categoryId, weight: '' }));
  });

  onMount(() => {
    void boot();
    return () => {
      if (photo) URL.revokeObjectURL(photo.url);
    };
  });

  const priced = $derived(
    rows.map((row) => {
      const hg = parseKg(row.weight);
      const price = priceOn(row.categoryId, at);
      const name = collector.catalog.find((c) => c.id === row.categoryId)?.name ?? row.categoryId;
      return {
        ...row,
        name,
        hg,
        price,
        subtotal: hg !== null && price !== null ? estimate(hg, price) : 0,
      };
    }),
  );
  const gross = $derived(priced.reduce((sum, row) => sum + row.subtotal, 0));
  const fee = $derived(pickup?.fee ?? 0);
  const net = $derived(Math.max(gross - fee, 0));
  const addable = $derived(
    collector.catalog.filter((c) => !rows.some((r) => r.categoryId === c.id)),
  );

  function add(): void {
    if (!adding) return;
    rows = [...rows, { categoryId: adding, weight: '' }];
    adding = '';
  }

  async function choosePhoto(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    const blob = await compressPhoto(file);
    if (photo) URL.revokeObjectURL(photo.url);
    photo = { clientId: newClientId(), blob, url: URL.createObjectURL(blob) };
  }

  async function submit(): Promise<void> {
    error = null;
    const weighed = priced.filter((row) => row.hg !== null && row.hg > 0);
    if (priced.some((row) => row.weight.trim() !== '' && row.hg === null)) {
      error = t('collector.weight_invalid');
      return;
    }
    if (weighed.length === 0) {
      error = t('collect.weighing_empty');
      return;
    }
    if (weighed.some((row) => row.price === null)) {
      error = t('collect.category_not_accepted');
      return;
    }
    if (!photo) {
      error = t('collect.scale_photo_required');
      return;
    }
    busy = true;
    await enqueue(
      'submit_weighing',
      id,
      {
        items: weighed.map((row) => ({
          categoryId: row.categoryId,
          actualHg: row.hg,
          pricePerKg: row.price,
        })),
        photoClientIds: [photo.clientId],
      },
      [{ clientId: photo.clientId, blob: photo.blob }],
    );
    await goto(`/petugas/${id}`, { replaceState: true });
  }
</script>

<svelte:head>
  <title>{t('collector.weigh')} · {t('app.name')}</title>
</svelte:head>

<SyncPill />
<main class="page has-footer">
  <header class="top">
    <h1>{t('collector.weigh')}</h1>
    <a class="btn link" href="/petugas/{id}">{t('common.back')}</a>
  </header>

  {#if !pickup}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else}
    <ul class="list-plain">
      {#each priced as row, index (row.categoryId)}
        <li class="card">
          <div class="top">
            <strong>{row.name}</strong>
            <button
              class="btn link danger-text"
              type="button"
              onclick={() => (rows = rows.filter((_, i) => i !== index))}
            >
              {t('schedule.remove')}
            </button>
          </div>
          <div class="row-fields">
            <div class="field">
              <label for="w-{row.categoryId}">{t('collector.weight_label')}</label>
              <input
                id="w-{row.categoryId}"
                class="code-input"
                type="text"
                inputmode="decimal"
                placeholder="0,0"
                bind:value={rows[index].weight}
              />
            </div>
            <p class="small tabular">
              {#if row.price !== null}
                {row.hg !== null ? formatKg(row.hg) : '—'} × {formatRupiah(row.price)} = {formatRupiah(
                  row.subtotal,
                )}
              {:else}
                {t('collect.category_not_accepted')}
              {/if}
            </p>
          </div>
        </li>
      {/each}
    </ul>

    {#if addable.length > 0}
      <div class="row-fields">
        <div class="field">
          <label for="add">{t('collector.add_category')}</label>
          <select id="add" bind:value={adding}>
            <option value="">—</option>
            {#each addable as category (category.id)}
              <option value={category.id}>{category.name}</option>
            {/each}
          </select>
        </div>
        <button class="btn secondary" type="button" disabled={!adding} onclick={add}
          >{t('schedule.add')}</button
        >
      </div>
    {/if}

    <section class="card">
      <label for="scale-photo" class="label">{t('collector.scale_photo')}</label>
      <input
        id="scale-photo"
        type="file"
        accept="image/*"
        capture="environment"
        onchange={choosePhoto}
      />
      {#if photo}
        <img src={photo.url} alt={t('collector.scale_photo')} class="preview" />
      {/if}
    </section>

    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}

    <footer class="sticky-footer">
      {#if net === 0 && gross > 0}
        <p class="banner warning" role="status">{t('confirm.net_zero')}</p>
      {/if}
      <dl class="details small">
        <div>
          <dt>{t('confirm.total')}</dt>
          <dd class="tabular">{formatRupiah(gross)}</dd>
        </div>
        <div>
          <dt>{t('booking.fee')}</dt>
          <dd class="tabular">−{formatRupiah(Math.min(fee, gross))}</dd>
        </div>
        <div>
          <dt><strong>{t('pickup.net')}</strong></dt>
          <dd class="tabular"><strong>{formatRupiah(net)}</strong></dd>
        </div>
      </dl>
      <button class="btn" type="button" disabled={busy} onclick={() => void submit()}
        >{t('collector.submit_weighing')}</button
      >
    </footer>
  {/if}
</main>

<style>
  .preview {
    max-width: 100%;
    border-radius: var(--radius);
  }
</style>
