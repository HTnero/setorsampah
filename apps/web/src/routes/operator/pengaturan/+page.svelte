<script lang="ts">
  /**
   * Operator settings (OPS-4): fee, minimum weight and payout methods (PRICE-7, BOOK-2),
   * accepted categories and prices from a chosen time (PRICE-2, PRICE-3). Works on the
   * phone and in the web admin.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { formatKg, formatRupiah, parseKg } from '$lib/booking';
  import { clockTime, errorText } from '$lib/errors';
  import { t, type MessageKey } from '$lib/i18n';
  import { session } from '$lib/session.svelte';

  interface Settings {
    bankSampah: {
      id: string;
      name: string;
      pickupFee: number;
      minWeightHg: number;
      payoutMethods: string[];
      payoutNote: string | null;
    };
    categories: Array<{
      id: string;
      name: string;
      accepted: boolean;
      currentPrice: number | null;
      scheduled: Array<{ pricePerKg: number; effectiveFrom: string }>;
    }>;
  }

  const METHODS = [
    { value: 'cash', label: 'payout.cash' },
    { value: 'ewallet', label: 'payout.ewallet' },
    { value: 'bank', label: 'payout.bank' },
  ] as const satisfies ReadonlyArray<{ value: string; label: MessageKey }>;

  let settings = $state<Settings | null>(null);
  let fee = $state('');
  let minKg = $state('');
  let methods = $state<string[]>([]);
  let payoutNote = $state('');
  let priceInputs = $state<Record<string, { price: string; from: string }>>({});
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  function apply(next: Settings): void {
    settings = next;
    fee = String(next.bankSampah.pickupFee);
    minKg = formatKg(next.bankSampah.minWeightHg).replace(' kg', '');
    methods = [...next.bankSampah.payoutMethods];
    payoutNote = next.bankSampah.payoutNote ?? '';
    priceInputs = Object.fromEntries(
      next.categories.map((c) => [c.id, priceInputs[c.id] ?? { price: '', from: '' }]),
    );
  }

  $effect(() => {
    if (session.me && session.me.mode !== 'operator') void goto('/', { replaceState: true });
  });

  onMount(() => {
    void (async () => {
      try {
        apply(await api<Settings>('GET', '/v1/ops/settings'));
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

  function saveGeneral(event: SubmitEvent): void {
    event.preventDefault();
    const pickupFee = Number(fee);
    const minWeightHg = parseKg(minKg);
    if (!Number.isInteger(pickupFee) || pickupFee < 0 || !minWeightHg || methods.length === 0) {
      error = t('error.validation_failed');
      return;
    }
    void run(async () => {
      apply(
        await api<Settings>('PUT', '/v1/ops/settings', {
          pickupFee,
          minWeightHg,
          payoutMethods: methods,
          payoutNote: payoutNote.trim() || null,
        }),
      );
      notice = t('ops.saved');
    });
  }

  function toggleMethod(method: string, on: boolean): void {
    methods = on ? [...new Set([...methods, method])] : methods.filter((m) => m !== method);
  }

  function setAccepted(categoryId: string, accepted: boolean): void {
    void run(async () => {
      apply(await api<Settings>('PUT', `/v1/ops/categories/${categoryId}`, { accepted }));
      notice = t('ops.saved');
    });
  }

  function setPrice(event: SubmitEvent, categoryId: string): void {
    event.preventDefault();
    const input = priceInputs[categoryId];
    const pricePerKg = Number(input?.price.replace(/\./g, ''));
    if (!input || !Number.isInteger(pricePerKg) || pricePerKg < 0 || input.price.trim() === '') {
      error = t('error.validation_failed');
      return;
    }
    void run(async () => {
      const result = await api<{ depositorsNotified: number; settings: Settings }>(
        'POST',
        '/v1/ops/prices',
        {
          categoryId,
          pricePerKg,
          ...(input.from ? { effectiveFrom: new Date(input.from).toISOString() } : {}),
        },
      );
      priceInputs = { ...priceInputs, [categoryId]: { price: '', from: '' } };
      apply(result.settings);
      notice = t('ops.price_saved', { n: result.depositorsNotified });
    });
  }

  function when(iso: string): string {
    const date = new Date(iso);
    return `${date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' })} ${clockTime(iso)}`;
  }
</script>

<svelte:head>
  <title>{t('ops.settings_title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide">
  <header class="top">
    <h1>{t('ops.settings_title')}</h1>
    <a class="btn link" href="/">{t('common.back')}</a>
  </header>

  {#if notice}
    <p class="banner success" role="status">{notice}</p>
  {/if}
  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  {#if !settings}
    {#if !error}<p class="loading" role="status">{t('common.loading')}</p>{/if}
  {:else}
    <p class="muted">{settings.bankSampah.name}</p>

    <form class="card" onsubmit={saveGeneral} novalidate>
      <h2>{t('ops.general_title')}</h2>
      <div class="field">
        <label for="fee">{t('ops.fee_label')}</label>
        <input id="fee" type="text" inputmode="numeric" bind:value={fee} />
      </div>
      <div class="field">
        <label for="min">{t('ops.min_label')}</label>
        <input id="min" type="text" inputmode="decimal" bind:value={minKg} />
      </div>
      <fieldset class="field">
        <legend class="label">{t('ops.methods_label')}</legend>
        {#each METHODS as method (method.value)}
          <label class="check">
            <input
              type="checkbox"
              checked={methods.includes(method.value)}
              onchange={(event) => toggleMethod(method.value, event.currentTarget.checked)}
            />
            <span>{t(method.label)}</span>
          </label>
        {/each}
      </fieldset>
      <div class="field">
        <label for="note">{t('ops.payout_note_label')}</label>
        <textarea id="note" rows="2" maxlength="300" bind:value={payoutNote}></textarea>
      </div>
      <button class="btn" type="submit" disabled={busy}>{t('common.save')}</button>
    </form>

    <section class="stack" aria-labelledby="categories-title">
      <h2 id="categories-title">{t('ops.categories_title')}</h2>
      <p class="muted small">{t('ops.categories_hint')}</p>
      {#each settings.categories as category (category.id)}
        <div class="card">
          <div class="top">
            <strong>{category.name}</strong>
            <label class="check">
              <input
                type="checkbox"
                checked={category.accepted}
                disabled={busy}
                onchange={(event) => setAccepted(category.id, event.currentTarget.checked)}
              />
              <span>{t('ops.accepted')}</span>
            </label>
          </div>
          <p class="small tabular">
            {category.currentPrice !== null
              ? t('prices.per_kg', { price: formatRupiah(category.currentPrice) })
              : t('ops.no_price')}
          </p>
          {#each category.scheduled as next (next.effectiveFrom)}
            <p class="small muted tabular">
              {t('ops.scheduled', {
                price: formatRupiah(next.pricePerKg),
                when: when(next.effectiveFrom),
              })}
            </p>
          {/each}
          {#if priceInputs[category.id]}
            <form class="row-fields" onsubmit={(event) => setPrice(event, category.id)} novalidate>
              <div class="field">
                <label for="price-{category.id}">{t('ops.new_price')}</label>
                <input
                  id="price-{category.id}"
                  type="text"
                  inputmode="numeric"
                  bind:value={priceInputs[category.id].price}
                />
              </div>
              <div class="field">
                <label for="from-{category.id}">{t('ops.price_from')}</label>
                <input
                  id="from-{category.id}"
                  type="datetime-local"
                  bind:value={priceInputs[category.id].from}
                />
                <span class="hint">{t('ops.price_from_hint')}</span>
              </div>
              <button class="btn secondary" type="submit" disabled={busy}
                >{t('ops.set_price')}</button
              >
            </form>
          {/if}
        </div>
      {/each}
    </section>
  {/if}
</main>
