<script lang="ts">
  /**
   * Home for each PWA mode (DESIGN 10.2, 10.5). Depositors see their address, upcoming
   * pickups with the code, and today's prices. Collector and operator homes link to
   * what exists so far; their lists arrive in phase 4.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import StatusChip from '$lib/components/StatusChip.svelte';
  import { api } from '$lib/api';
  import {
    formatRupiah,
    OPEN_STATUSES,
    windowLabel,
    type AddressResponse,
    type Pickup,
    type PickupSummary,
    type PricesResponse,
  } from '$lib/booking';
  import { rememberCode } from '$lib/codes';
  import { t } from '$lib/i18n';
  import { modeName } from '$lib/modes';
  import { firstName } from '$lib/nav';
  import { session, takeNotice } from '$lib/session.svelte';

  let notice = $state<string | null>(null);
  let address = $state<AddressResponse | null>(null);
  let upcoming = $state<Pickup[]>([]);
  let prices = $state<PricesResponse | null>(null);
  let offline = $state(false);

  const me = $derived(session.me);

  async function loadDepositor(): Promise<void> {
    try {
      address = await api<AddressResponse>('GET', '/v1/me/address');
      const list = await api<{ pickups: PickupSummary[] }>('GET', '/v1/pickups');
      const open = list.pickups.filter((p) => OPEN_STATUSES.includes(p.status)).slice(0, 2);
      upcoming = await Promise.all(open.map((p) => api<Pickup>('GET', `/v1/pickups/${p.id}`)));
      for (const pickup of upcoming) if (pickup.code) rememberCode(pickup.id, pickup.code);
      if (address.coverage.covered) prices = await api<PricesResponse>('GET', '/v1/prices');
    } catch {
      offline = true;
    }
  }

  onMount(() => {
    notice = takeNotice();
    if (session.me?.mode === 'depositor') void loadDepositor();
    if (session.me?.mode === 'collector') void goto('/petugas', { replaceState: true });
  });

  $effect(() => {
    if (me?.mode === 'admin') void goto('/admin', { replaceState: true });
  });

  const teaser = $derived(prices?.banks[0]?.categories.slice(0, 3) ?? []);
</script>

<svelte:head>
  <title>{t('app.name')}</title>
</svelte:head>

<main class="page">
  {#if me}
    <header class="top">
      <div>
        <h1>{t('home.greeting', { name: firstName(me.name) })}</h1>
        <p class="muted small">{t('home.mode_label', { mode: modeName(me.mode) })}</p>
      </div>
      {#if me.mode !== 'depositor'}
        <a class="btn secondary inline" href="/akun">{t('home.account')}</a>
      {/if}
    </header>

    {#if notice}
      <p class="banner success" role="status">{notice}</p>
    {/if}

    {#if me.mode === 'depositor'}
      {#if me.status === 'pending_guardian_consent'}
        <p class="banner warning" role="status">{t('home.guardian_pending')}</p>
      {/if}
      {#if offline}
        <p class="banner warning" role="status">{t('home.offline')}</p>
      {/if}

      {#if address && !address.address}
        <section class="card">
          <h2>{t('home.next_title')}</h2>
          <p>{t('home.next_address')}</p>
          <a class="btn" href="/alamat">{t('address.title')}</a>
        </section>
      {:else if address && !address.coverage.covered}
        <section class="card">
          <h2>{t('address.outside_title')}</h2>
          <p>{t('address.outside_body')}</p>
          <a class="btn secondary" href="/alamat">{t('address.title')}</a>
        </section>
      {/if}

      {#if upcoming.length > 0}
        <h2>{t('home.upcoming')}</h2>
        <ul class="list-plain">
          {#each upcoming as pickup (pickup.id)}
            <li>
              <a class="option" href="/penjemputan/{pickup.id}">
                <StatusChip status={pickup.status} />
                <span class="tabular">
                  {windowLabel(pickup.window.startAt, pickup.window.endAt, pickup.bankSampah.tz)}
                </span>
                <span class="muted small">
                  {pickup.collector ? `${pickup.collector.name} · ` : ''}{pickup.bankSampah.name}
                </span>
                {#if pickup.code}
                  <span class="tabular"
                    >{t('home.code', { code: pickup.code.split('').join(' ') })}</span
                  >
                {/if}
              </a>
            </li>
          {/each}
        </ul>
      {/if}

      {#if teaser.length > 0}
        <section class="card">
          <div class="top">
            <h2>{t('home.prices_today')}</h2>
            <a class="btn link" href="/harga">{t('home.see_all')}</a>
          </div>
          <p class="small tabular">
            {teaser.map((c) => `${c.name} ${formatRupiah(c.pricePerKg)}/kg`).join(' · ')}
          </p>
        </section>
      {/if}

      {#if address?.coverage.covered && me.status === 'active'}
        <a class="btn" href="/setor">{t('home.book')}</a>
      {/if}
    {:else if me.mode === 'collector'}
      <section class="card">
        <p>{t('home.collector_note')}</p>
      </section>
    {:else if me.mode === 'operator'}
      <ul class="list-plain">
        <li>
          <a class="option" href="/operator/penjemputan">
            <strong>{t('opspickup.title')}</strong>
            <span class="muted">{t('opspickup.hint')}</span>
          </a>
        </li>
        <li>
          <a class="option" href="/operator/pencairan">
            <strong>{t('opspay.title')}</strong>
            <span class="muted">{t('opspay.hint')}</span>
          </a>
        </li>
        <li>
          <a class="option" href="/operator/serah-terima">
            <strong>{t('opshand.title')}</strong>
            <span class="muted">{t('opshand.hint')}</span>
          </a>
        </li>
        <li>
          <a class="option" href="/operator/laporan">
            <strong>{t('report.title')}</strong>
            <span class="muted">{t('report.hint')}</span>
          </a>
        </li>
        <li>
          <a class="option" href="/operator/sengketa">
            <strong>{t('opsdispute.title')}</strong>
            <span class="muted">{t('opsdispute.hint')}</span>
          </a>
        </li>
        <li>
          <a class="option" href="/operator/pengaturan">
            <strong>{t('ops.settings_title')}</strong>
            <span class="muted">{t('ops.settings_hint')}</span>
          </a>
        </li>
        <li>
          <a class="option" href="/operator/jadwal">
            <strong>{t('ops.schedule_title')}</strong>
            <span class="muted">{t('ops.schedule_hint')}</span>
          </a>
        </li>
        <li>
          <a class="option" href="/operator/reset-pin">
            <strong>{t('home.operator_pin_resets')}</strong>
            <span class="muted">{t('opsreset.intro')}</span>
          </a>
        </li>
      </ul>
    {/if}
  {/if}
</main>
