<script lang="ts">
  /**
   * Choose a new PIN and enter it again (AUTH-3). Weak PINs are refused here with the
   * same rules the server applies, so the person learns why straight away.
   */
  import { pinProblem } from '@setorsampah/shared';
  import { pinProblemText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import PinPad from './PinPad.svelte';

  interface Props {
    busy?: boolean;
    /** An error from the server; a new one sends the person back to the first entry. */
    error?: string | null;
    onDone: (pin: string) => void;
  }

  let { busy = false, error = null, onDone }: Props = $props();

  let step = $state<'first' | 'confirm'>('first');
  let first = $state('');
  let value = $state('');
  let localError = $state<string | null>(null);

  $effect(() => {
    if (error) {
      step = 'first';
      first = '';
      value = '';
    }
  });

  function chosen(pin: string): void {
    const problem = pinProblem(pin);
    value = '';
    if (problem) {
      localError = pinProblemText(problem);
      return;
    }
    localError = null;
    first = pin;
    step = 'confirm';
  }

  function confirmed(pin: string): void {
    if (pin !== first) {
      localError = t('pin.mismatch');
      first = '';
      value = '';
      step = 'first';
      return;
    }
    localError = null;
    onDone(pin);
  }

  const shownError = $derived(localError ?? error);
</script>

{#if step === 'first'}
  <PinPad bind:value label={t('pin.create_label')} disabled={busy} onComplete={chosen} />
{:else}
  <PinPad bind:value label={t('pin.confirm_label')} disabled={busy} onComplete={confirmed} />
{/if}

{#if shownError}
  <p class="banner danger" role="alert">{shownError}</p>
{/if}
