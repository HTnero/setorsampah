<script lang="ts">
  /** Today's prices for the depositor's address (PRICE-5). */
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import { formatKg, formatRupiah, type PricesResponse } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';

  let prices = $state<PricesResponse | null>(null);
  let error = $state<string | null>(null);

  onMount(() => {
    void (async () => {
      try {
        prices = await api<PricesResponse>('GET', '/v1/prices');
      } catch (err) {
        error = errorText(err);
      }
    })();
  });
</script>

<svelte:head>
  <title>{t('prices.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <h1>{t('prices.title')}</h1>
    <a class="btn link" href="/">{t('common.back')}</a>
  </header>

  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {:else if !prices}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if !prices.covered}
    <section class="card">
      <p>{t('prices.no_address')}</p>
      <a class="btn secondary" href="/alamat">{t('address.title')}</a>
    </section>
  {:else}
    {#each prices.banks.slice(0, 1) as bank (bank.id)}
      <section class="card" aria-labelledby="bank-{bank.id}">
        <h2 id="bank-{bank.id}">{bank.name}</h2>
        <dl class="details">
          {#each bank.categories as category (category.id)}
            <div>
              <dt>
                {category.name}
                {#if category.guidance}<span class="muted small"><br />{category.guidance}</span
                  >{/if}
              </dt>
              <dd class="tabular">
                {t('prices.per_kg', { price: formatRupiah(category.pricePerKg) })}
              </dd>
            </div>
          {/each}
        </dl>
        <p class="muted small">
          {t('prices.terms', { fee: formatRupiah(bank.pickupFee), kg: formatKg(bank.minWeightHg) })}
        </p>
      </section>
    {/each}
    <p class="muted small">{t('booking.estimate_note')}</p>
  {/if}
</main>
