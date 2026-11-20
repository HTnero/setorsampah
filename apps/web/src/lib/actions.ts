/** Moves focus to the element once it is on the page, when `enabled` is true. */
export function focusOnMount(node: HTMLElement, enabled = true): void {
  if (enabled) queueMicrotask(() => node.focus());
}
