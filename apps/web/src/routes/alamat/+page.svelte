<script lang="ts">
  /**
   * Pickup address: a map pin, the address in words and a landmark (AREA-2). The pin
   * decides which bank sampah serves it; outside every area the person can ask to be
   * told when service arrives (AREA-5, DESIGN 10.7).
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import MapView from '$lib/components/MapView.svelte';
  import { api } from '$lib/api';
  import type { AddressResponse, LatLng } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { safeReturnPath } from '$lib/nav';

  /** Grogol, West Jakarta: where the pilot starts. */
  const DEFAULT_CENTER: LatLng = { lat: -6.169, lng: 106.79 };

  let loaded = $state(false);
  let point = $state<LatLng | null>(null);
  let focus = $state<LatLng | null>(null);
  let text = $state('');
  let landmark = $state('');
  let result = $state<AddressResponse | null>(null);
  let busy = $state(false);
  let locating = $state(false);
  let error = $state<string | null>(null);
  let interestSent = $state(false);

  onMount(() => {
    void (async () => {
      try {
        const current = await api<AddressResponse>('GET', '/v1/me/address');
        if (current.address) {
          point = { lat: current.address.lat, lng: current.address.lng };
          text = current.address.text;
          landmark = current.address.landmark ?? '';
          result = current;
        }
      } catch (err) {
        error = errorText(err);
      } finally {
        loaded = true;
      }
    })();
  });

  function locate(): void {
    if (!('geolocation' in navigator)) {
      error = t('address.locate_failed');
      return;
    }
    locating = true;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        point = { lat: position.coords.latitude, lng: position.coords.longitude };
        focus = point;
        locating = false;
      },
      () => {
        error = t('address.locate_failed');
        locating = false;
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!point) {
      error = t('address.pin_required');
      return;
    }
    busy = true;
    error = null;
    try {
      result = await api<AddressResponse>('PUT', '/v1/me/address', {
        ...point,
        text: text.trim(),
        landmark: landmark.trim() || undefined,
      });
      const back = safeReturnPath(page.url.searchParams.get('lanjut'));
      if (result.coverage.covered && back) await goto(back);
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function registerInterest(): Promise<void> {
    if (!point) return;
    busy = true;
    try {
      await api('POST', '/v1/interest', point);
      interestSent = true;
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('address.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  <header class="top">
    <h1>{t('address.title')}</h1>
    <a class="btn link" href="/">{t('common.back')}</a>
  </header>

  {#if !loaded}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else}
    <p class="muted">{t('address.intro')}</p>
    <MapView
      label={t('address.map_label')}
      center={point ?? DEFAULT_CENTER}
      mode="point"
      bind:point
      {focus}
    />
    <button class="btn secondary" type="button" disabled={locating} onclick={locate}>
      {locating ? t('common.loading') : t('address.use_location')}
    </button>

    <form class="stack" onsubmit={save} novalidate>
      <div class="field">
        <label for="address-text">{t('address.text_label')}</label>
        <input
          id="address-text"
          type="text"
          maxlength="300"
          autocomplete="street-address"
          bind:value={text}
        />
      </div>
      <div class="field">
        <label for="address-landmark">{t('address.landmark_label')}</label>
        <input id="address-landmark" type="text" maxlength="200" bind:value={landmark} />
        <span class="hint">{t('address.landmark_hint')}</span>
      </div>

      {#if error}
        <p class="banner danger" role="alert">{error}</p>
      {/if}

      {#if result}
        {#if result.coverage.covered}
          <p class="banner success" role="status">
            {t('address.covered', { name: result.coverage.banks[0]?.name ?? '' })}
          </p>
        {:else}
          <section class="card" aria-labelledby="outside-title">
            <h2 id="outside-title">{t('address.outside_title')}</h2>
            <p>{t('address.outside_body')}</p>
            {#if interestSent}
              <p class="banner success" role="status">{t('address.interest_sent')}</p>
            {:else}
              <button
                class="btn secondary"
                type="button"
                disabled={busy}
                onclick={() => void registerInterest()}
              >
                {t('address.notify_me')}
              </button>
            {/if}
          </section>
        {/if}
      {/if}

      <button class="btn" type="submit" disabled={busy || !point || text.trim() === ''}>
        {busy ? t('common.saving') : t('address.save')}
      </button>
    </form>
  {/if}
</main>
