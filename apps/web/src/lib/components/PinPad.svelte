<script lang="ts">
  /**
   * Six-digit PIN entry with on-screen keys (DESIGN 10.3). The digits are never shown,
   * and a physical keyboard works too.
   */
  import { t } from '$lib/i18n';

  interface Props {
    value?: string;
    label: string;
    disabled?: boolean;
    onComplete?: (pin: string) => void;
  }

  let { value = $bindable(''), label, disabled = false, onComplete }: Props = $props();

  const uid = $props.id();
  const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  const SLOTS = [0, 1, 2, 3, 4, 5];

  function press(digit: string): void {
    if (disabled || value.length >= 6) return;
    value += digit;
    if (value.length === 6) onComplete?.(value);
  }

  function backspace(): void {
    if (!disabled) value = value.slice(0, -1);
  }

  function onKeydown(event: KeyboardEvent): void {
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      press(event.key);
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      backspace();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="pinpad" role="group" aria-labelledby="{uid}-label">
  <p id="{uid}-label" class="pinpad-label">{label}</p>
  <div class="pin-dots" aria-hidden="true">
    {#each SLOTS as slot (slot)}
      <span class="pin-dot" class:filled={slot < value.length}></span>
    {/each}
  </div>
  <p class="visually-hidden" aria-live="polite">{t('pin.entered', { n: value.length })}</p>
  <div class="pin-keys">
    {#each DIGITS as digit (digit)}
      <button type="button" class="pin-key" {disabled} onclick={() => press(digit)}>{digit}</button>
    {/each}
    <span></span>
    <button type="button" class="pin-key" {disabled} onclick={() => press('0')}>0</button>
    <button
      type="button"
      class="pin-key"
      {disabled}
      aria-label={t('pin.delete_digit')}
      onclick={backspace}>⌫</button
    >
  </div>
</div>

<style>
  .pinpad {
    display: grid;
    gap: var(--space-4);
    justify-items: center;
  }

  .pinpad-label {
    margin: 0;
    font-weight: 600;
    text-align: center;
  }

  .pin-dots {
    display: flex;
    gap: var(--space-3);
  }

  .pin-dot {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 2px solid var(--color-brand);
  }

  .pin-dot.filled {
    background: var(--color-brand);
  }

  .pin-keys {
    display: grid;
    grid-template-columns: repeat(3, 72px);
    gap: var(--space-3);
  }

  .pin-key {
    height: 56px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
    color: var(--color-text);
    font-size: var(--font-h2);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }

  .pin-key:active:not(:disabled) {
    background: var(--color-surface-muted);
  }

  .pin-key:disabled {
    opacity: 0.5;
    cursor: default;
  }
</style>
