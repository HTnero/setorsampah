<script lang="ts">
  /**
   * What a dispute is about, with everything recorded (DISP-2): the pickup's items,
   * timeline with device and server times and locations, photos and codes; or the
   * payout's method, dates, reference and signed slip.
   */
  import { formatKg, formatRupiah } from '$lib/booking';
  import type { DisputeDetail } from '$lib/disputes';
  import { clockTime } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { METHOD_LABEL, shortDate } from '$lib/payouts';

  interface Props {
    dispute: DisputeDetail;
  }

  let { dispute }: Props = $props();

  const when = (iso: string | null) => (iso ? `${shortDate(iso)} ${clockTime(iso)}` : '—');
</script>

{#if dispute.pickup}
  <dl class="details">
    <div>
      <dt>{t('dispute.collector')}</dt>
      <dd>{dispute.pickup.collectorName ?? '—'}</dd>
    </div>
    <div>
      <dt>{t('confirm.total')}</dt>
      <dd class="tabular">
        {formatRupiah(dispute.pickup.gross ?? 0)} − {formatRupiah(dispute.pickup.fee)} =
        {formatRupiah(dispute.pickup.net ?? 0)}
      </dd>
    </div>
    <div>
      <dt>{t('dispute.completed_at')}</dt>
      <dd>{when(dispute.pickup.completedAt)}</dd>
    </div>
  </dl>
  {#if dispute.items && dispute.items.length > 0}
    <h3>{t('dispute.items')}</h3>
    <ul class="list-plain small tabular">
      {#each dispute.items as item, i (i)}
        <li>
          {item.attempt > 1 ? `(${item.attempt}) ` : ''}{item.name}: {item.actualHg === null
            ? '—'
            : formatKg(item.actualHg)} × {formatRupiah(item.pricePerKg ?? 0)} = {formatRupiah(
            item.subtotal ?? 0,
          )}
        </li>
      {/each}
    </ul>
  {/if}
  {#if dispute.timeline && dispute.timeline.length > 0}
    <h3>{t('dispute.timeline')}</h3>
    <ol class="small">
      {#each dispute.timeline as event, i (i)}
        <li>
          {event.to} · {event.actorRole} · {when(event.serverTime)}{event.deviceTime
            ? ` (${t('dispute.device_time')} ${clockTime(event.deviceTime)})`
            : ''}{event.location
            ? ` · ${event.location.lat.toFixed(5)}, ${event.location.lng.toFixed(5)}`
            : ''}
        </li>
      {/each}
    </ol>
  {/if}
  {#if dispute.codes && dispute.codes.length > 0}
    <h3>{t('dispute.codes')}</h3>
    <ul class="list-plain small">
      {#each dispute.codes as code, i (i)}
        <li>{code.mode} · {code.result} · {when(code.enteredAt)}</li>
      {/each}
    </ul>
  {/if}
  {#if dispute.pickupPhotos && dispute.pickupPhotos.some((p) => p.stored)}
    <h3>{t('dispute.pickup_photos')}</h3>
    <div class="photos">
      {#each dispute.pickupPhotos.filter((p) => p.stored) as photo (photo.clientId)}
        <img src="/v1/photos/{photo.clientId}" alt={photo.kind} loading="lazy" />
      {/each}
    </div>
  {/if}
{:else if dispute.payout}
  <dl class="details">
    <div>
      <dt>{t('saldo.amount')}</dt>
      <dd class="tabular">{formatRupiah(dispute.payout.amount)}</dd>
    </div>
    <div>
      <dt>{t('saldo.method')}</dt>
      <dd>{t(METHOD_LABEL[dispute.payout.method])}</dd>
    </div>
    <div>
      <dt>{t('dispute.paid_at')}</dt>
      <dd>
        {when(dispute.payout.paidAt)}{dispute.payout.paidBy ? ` · ${dispute.payout.paidBy}` : ''}
      </dd>
    </div>
    {#if dispute.payout.transferReference}
      <div>
        <dt>{t('opspay.transfer_reference')}</dt>
        <dd>{dispute.payout.transferReference}</dd>
      </div>
    {/if}
  </dl>
  {#if dispute.payout.hasSlip}
    <div class="photos">
      <img src="/v1/payouts/{dispute.payout.id}/slip" alt={t('opspay.slip_photo')} loading="lazy" />
    </div>
  {/if}
{/if}

{#if dispute.photos > 0}
  <h3>{t('dispute.evidence')}</h3>
  <div class="photos">
    {#each Array.from({ length: dispute.photos }, (_, i) => i + 1) as n (n)}
      <img src="/v1/disputes/{dispute.id}/photos/{n}" alt={t('dispute.evidence')} loading="lazy" />
    {/each}
  </div>
{/if}

<style>
  .photos {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .photos img {
    width: 96px;
    height: 96px;
    object-fit: cover;
    border-radius: var(--radius);
    border: 1px solid var(--color-border);
  }
</style>
