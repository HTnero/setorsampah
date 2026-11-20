<script lang="ts">
  /** Collector: today's and tomorrow's pickups, by window, available offline (COLL-1, COLL-5). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import StatusChip from '$lib/components/StatusChip.svelte';
  import SyncPill from '$lib/components/SyncPill.svelte';
  import { formatKg, windowLabel } from '$lib/booking';
  import { boot, collector, refresh, returned } from '$lib/collector/queue.svelte';
  import { clockTime } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { firstName } from '$lib/nav';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'collector') void goto('/', { replaceState: true });
  });

  onMount(() => {
    void boot();
  });

  const totalHg = (items: Array<{ estimatedHg: number | null }>) =>
    items.reduce((sum, item) => sum + (item.estimatedHg ?? 0), 0);
</script>

<svelte:head>
  <title>{t('collector.today')} · {t('app.name')}</title>
</svelte:head>

<SyncPill />
<main class="page">
  <header class="top">
    <div>
      <h1>{t('collector.today')}</h1>
      {#if session.me}<p class="muted small">
          {t('home.greeting', { name: firstName(session.me.name) })}
        </p>{/if}
    </div>
    <a class="btn secondary inline" href="/akun">{t('home.account')}</a>
  </header>

  {#if collector.savedAt && !collector.online}
    <p class="banner warning" role="status">
      {t('collector.offline_since', { time: clockTime(collector.savedAt) })}
    </p>
  {/if}

  {#each collector.returnWaste as item (item.id)}
    <section class="banner danger" role="alert">
      <p><strong>{t('collector.return_waste_title')}</strong> {item.address}</p>
      <button class="btn link" type="button" onclick={() => void returned(item.id)}
        >{t('collector.return_waste_done')}</button
      >
    </section>
  {/each}

  <a class="option" href="/petugas/serah-terima">
    <strong>{t('handover.title')}</strong>
    <span class="muted small">{t('handover.card_hint')}</span>
  </a>

  {#if !collector.loaded}
    <p class="loading" role="status">{t('common.loading')}</p>
  {:else if collector.pickups.length === 0}
    <section class="card">
      <p>{t('collector.empty')}</p>
      <button class="btn secondary" type="button" onclick={() => void refresh()}
        >{t('common.retry')}</button
      >
    </section>
  {:else}
    <p class="muted small">{t('collector.count', { n: collector.pickups.length })}</p>
    <ul class="list-plain">
      {#each collector.pickups as pickup (pickup.id)}
        <li>
          <a class="option" href="/petugas/{pickup.id}">
            <span class="top">
              <StatusChip status={pickup.status} />
              {#if pickup.awaitingVerification}<span class="chip warning"
                  >{t('collector.awaiting_verification')}</span
                >{/if}
            </span>
            <strong class="tabular"
              >{windowLabel(pickup.window.startAt, pickup.window.endAt)}</strong
            >
            <span
              >{pickup.address.text}{pickup.address.landmark
                ? ` · ${pickup.address.landmark}`
                : ''}</span
            >
            <span class="muted small">
              {pickup.items.map((i) => i.name).join(', ')} · ±{formatKg(totalHg(pickup.items))}
            </span>
            {#if collector.notices[pickup.id]}<span class="small"
                >{collector.notices[pickup.id]}</span
              >{/if}
          </a>
        </li>
      {/each}
    </ul>
  {/if}
</main>
