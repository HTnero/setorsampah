<script lang="ts">
  /** The 6-digit OTP field; phones can fill it from the message (autocomplete). */
  import { focusOnMount } from '$lib/actions';

  interface Props {
    value?: string;
    label: string;
    disabled?: boolean;
    focus?: boolean;
    onComplete?: (code: string) => void;
  }

  let {
    value = $bindable(''),
    label,
    disabled = false,
    focus = false,
    onComplete,
  }: Props = $props();

  const uid = $props.id();

  function onInput(event: Event & { currentTarget: HTMLInputElement }): void {
    const digits = event.currentTarget.value.replace(/\D/g, '').slice(0, 6);
    event.currentTarget.value = digits;
    value = digits;
    if (digits.length === 6) onComplete?.(digits);
  }
</script>

<div class="field">
  <label for={uid}>{label}</label>
  <input
    id={uid}
    class="code-input"
    type="text"
    inputmode="numeric"
    autocomplete="one-time-code"
    maxlength="6"
    {value}
    {disabled}
    oninput={onInput}
    use:focusOnMount={focus}
  />
</div>
