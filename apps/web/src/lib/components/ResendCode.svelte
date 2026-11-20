<script lang="ts">
  /** Countdown to the next allowed resend, then the resend buttons (AUTH-2). */
  import { t } from '$lib/i18n';

  interface Props {
    resendAfter: string;
    busy?: boolean;
    allowSms?: boolean;
    onResend: (channel?: 'sms') => void;
  }

  let { resendAfter, busy = false, allowSms = false, onResend }: Props = $props();

  let now = $state(Date.now());

  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  const waitSeconds = $derived(
    Math.max(0, Math.ceil((new Date(resendAfter).getTime() - now) / 1000)),
  );
  const waitText = $derived(
    `${Math.floor(waitSeconds / 60)}:${String(waitSeconds % 60).padStart(2, '0')}`,
  );
</script>

{#if waitSeconds > 0}
  <p class="muted small">{t('otp.resend_in', { time: waitText })}</p>
{:else}
  <div class="row-actions">
    <button type="button" class="btn link" disabled={busy} onclick={() => onResend()}>
      {t('otp.resend')}
    </button>
    {#if allowSms}
      <button type="button" class="btn link" disabled={busy} onclick={() => onResend('sms')}>
        {t('otp.resend_sms')}
      </button>
    {/if}
  </div>
{/if}
