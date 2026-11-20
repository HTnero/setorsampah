<script lang="ts">
  /**
   * Platform admin: one bank sampah, new or existing (ADM-1, AREA-1). The service area is
   * drawn by tapping its corners on the map; the hub is one tap in hub mode.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import MapView from '$lib/components/MapView.svelte';
  import { api } from '$lib/api';
  import type { LatLng } from '$lib/booking';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';

  interface Staff {
    id: string;
    name: string;
    email: string | null;
    role: string;
    active: boolean;
  }
  interface Bank {
    id: string;
    name: string;
    tz: string;
    status: string;
    hub: LatLng;
    hubAddress: string | null;
    serviceArea: { type: 'Polygon'; coordinates: number[][][] };
    staff?: Staff[];
  }

  const DEFAULT_CENTER: LatLng = { lat: -6.169, lng: 106.79 };
  const ZONES = [
    { value: 'Asia/Jakarta', label: 'WIB' },
    { value: 'Asia/Makassar', label: 'WITA' },
    { value: 'Asia/Jayapura', label: 'WIT' },
  ];

  const isNew = $derived(page.params.id === 'baru');

  let loaded = $state(false);
  let bank = $state<Bank | null>(null);
  let name = $state('');
  let tz = $state('Asia/Jakarta');
  let hubAddress = $state('');
  let hub = $state<LatLng | null>(null);
  let area = $state<LatLng[]>([]);
  let mapMode = $state<'polygon' | 'point'>('polygon');
  let reason = $state('');
  let operator = $state({ name: '', email: '', password: '', phone: '' });
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  function fill(next: Bank): void {
    bank = next;
    name = next.name;
    tz = next.tz;
    hubAddress = next.hubAddress ?? '';
    hub = next.hub;
    const ring = next.serviceArea.coordinates[0] ?? [];
    area = ring.slice(0, -1).map(([lng, lat]) => ({ lat: lat ?? 0, lng: lng ?? 0 }));
  }

  async function load(): Promise<void> {
    fill(await api<Bank>('GET', `/v1/admin/bank-sampah/${page.params.id}`));
  }

  onMount(() => {
    void (async () => {
      try {
        if (!isNew) await load();
      } catch (err) {
        error = errorText(err);
      } finally {
        loaded = true;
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

  function save(event: SubmitEvent): void {
    event.preventDefault();
    const first = area[0];
    if (!hub || area.length < 3 || !first || name.trim() === '') {
      error = t('adminbank.incomplete');
      return;
    }
    const ring = [...area, first].map((p) => [p.lng, p.lat]);
    const body = {
      name: name.trim(),
      tz,
      hub,
      hubAddress: hubAddress.trim() || null,
      serviceArea: { type: 'Polygon', coordinates: [ring] },
    };
    void run(async () => {
      if (isNew) {
        const created = await api<Bank>('POST', '/v1/admin/bank-sampah', body);
        await goto(`/admin/bank-sampah/${created.id}`, { replaceState: true });
        await load();
      } else {
        await api<Bank>('PUT', `/v1/admin/bank-sampah/${page.params.id}`, body);
        await load();
      }
      notice = t('ops.saved');
    });
  }

  function setStatus(action: 'suspend' | 'reactivate'): void {
    if (reason.trim().length < 3) {
      error = t('schedule.reason_required');
      return;
    }
    void run(async () => {
      await api('POST', `/v1/admin/bank-sampah/${page.params.id}/${action}`, {
        reason: reason.trim(),
      });
      reason = '';
      await load();
      notice = t('ops.saved');
    });
  }

  function addOperator(event: SubmitEvent): void {
    event.preventDefault();
    void run(async () => {
      await api('POST', `/v1/admin/bank-sampah/${page.params.id}/operators`, {
        name: operator.name.trim(),
        email: operator.email.trim(),
        password: operator.password,
        ...(operator.phone.trim() ? { phone: operator.phone.trim() } : {}),
      });
      operator = { name: '', email: '', password: '', phone: '' };
      await load();
      notice = t('adminbank.operator_added');
    });
  }
</script>

<svelte:head>
  <title>{isNew ? t('adminbank.add') : name} · {t('app.name')}</title>
</svelte:head>

<main class="page wide">
  <header class="top">
    <h1>{isNew ? t('adminbank.add') : name}</h1>
    <a class="btn link" href="/admin/bank-sampah">{t('adminbank.title')}</a>
  </header>

  {#if notice}
    <p class="banner success" role="status">{notice}</p>
  {/if}
  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  {#if loaded}
    <form class="card" onsubmit={save} novalidate>
      <div class="field">
        <label for="name">{t('adminbank.name')}</label>
        <input id="name" type="text" maxlength="120" bind:value={name} />
      </div>
      <div class="field">
        <label for="tz">{t('adminbank.tz')}</label>
        <select id="tz" bind:value={tz}>
          {#each ZONES as zone (zone.value)}
            <option value={zone.value}>{zone.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="hub-address">{t('adminbank.hub_address')}</label>
        <input id="hub-address" type="text" maxlength="300" bind:value={hubAddress} />
      </div>

      <fieldset class="field">
        <legend class="label">{t('adminbank.map_mode')}</legend>
        <label class="check">
          <input type="radio" name="map-mode" value="polygon" bind:group={mapMode} />
          <span>{t('adminbank.mode_area', { n: area.length })}</span>
        </label>
        <label class="check">
          <input type="radio" name="map-mode" value="point" bind:group={mapMode} />
          <span>{hub ? t('adminbank.mode_hub_set') : t('adminbank.mode_hub')}</span>
        </label>
      </fieldset>
      <MapView
        label={t('adminbank.map_label')}
        center={hub ?? DEFAULT_CENTER}
        mode={mapMode}
        bind:point={hub}
        bind:polygon={area}
      />
      <div class="row-buttons">
        <button
          class="btn secondary"
          type="button"
          disabled={area.length === 0}
          onclick={() => (area = area.slice(0, -1))}>{t('adminbank.undo_corner')}</button
        >
        <button
          class="btn secondary"
          type="button"
          disabled={area.length === 0}
          onclick={() => (area = [])}
        >
          {t('adminbank.clear_area')}
        </button>
      </div>
      <button class="btn" type="submit" disabled={busy}>{t('common.save')}</button>
    </form>

    {#if bank && !isNew}
      <section class="card" aria-labelledby="status-title">
        <h2 id="status-title">{t('adminbank.status_title')}</h2>
        <p>{bank.status === 'active' ? t('adminbank.active') : t('adminbank.suspended')}</p>
        <div class="field">
          <label for="reason">{t('schedule.reason_label')}</label>
          <input id="reason" type="text" maxlength="300" bind:value={reason} />
        </div>
        {#if bank.status === 'active'}
          <button
            class="btn danger"
            type="button"
            disabled={busy}
            onclick={() => setStatus('suspend')}
          >
            {t('adminbank.suspend')}
          </button>
        {:else}
          <button
            class="btn secondary"
            type="button"
            disabled={busy}
            onclick={() => setStatus('reactivate')}
          >
            {t('adminbank.reactivate')}
          </button>
        {/if}
      </section>

      <section class="card" aria-labelledby="staff-title">
        <h2 id="staff-title">{t('adminbank.staff_title')}</h2>
        <ul class="list-plain">
          {#each bank.staff ?? [] as member (member.id)}
            <li class="top">
              <span>{member.name}<span class="muted small"> · {member.email ?? ''}</span></span>
              <span class="chip"
                >{member.role === 'operator' ? t('mode.operator') : t('mode.collector')}</span
              >
            </li>
          {/each}
        </ul>
        <form class="stack" onsubmit={addOperator} novalidate>
          <h3>{t('adminbank.add_operator')}</h3>
          <div class="field">
            <label for="op-name">{t('account.name_label')}</label>
            <input id="op-name" type="text" maxlength="120" bind:value={operator.name} />
          </div>
          <div class="field">
            <label for="op-email">{t('admin.email_label')}</label>
            <input id="op-email" type="email" autocomplete="off" bind:value={operator.email} />
          </div>
          <div class="field">
            <label for="op-password">{t('adminbank.operator_password')}</label>
            <input
              id="op-password"
              type="password"
              autocomplete="new-password"
              bind:value={operator.password}
            />
            <span class="hint">{t('adminbank.operator_password_hint')}</span>
          </div>
          <div class="field">
            <label for="op-phone">{t('adminbank.operator_phone')}</label>
            <input id="op-phone" type="tel" inputmode="tel" bind:value={operator.phone} />
          </div>
          <button
            class="btn secondary"
            type="submit"
            disabled={busy || operator.password.length < 12 || operator.email.trim() === ''}
          >
            {t('adminbank.add_operator')}
          </button>
        </form>
      </section>
    {/if}
  {:else}
    <p class="loading" role="status">{t('common.loading')}</p>
  {/if}
</main>
