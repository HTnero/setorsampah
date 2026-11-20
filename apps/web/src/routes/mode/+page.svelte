<script lang="ts">
  /** "Masuk sebagai": for people with a depositor and a staff account (AUTH-8, DESIGN 10.2). */
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { MODE_LABELS } from '$lib/modes';
  import { homeFor, safeReturnPath } from '$lib/nav';
  import { session, signedIn } from '$lib/session.svelte';
  import type { Me, Mode } from '$lib/types';

  let busy = $state(false);
  let error = $state<string | null>(null);

  const me = $derived(session.me);

  $effect(() => {
    if (me && me.modes.length <= 1) void goto(homeFor(me.mode), { replaceState: true });
  });

  async function choose(mode: Mode): Promise<void> {
    busy = true;
    error = null;
    try {
      const updated = await api<Me>('POST', '/v1/auth/mode', { mode });
      signedIn(updated);
      const back = safeReturnPath(page.url.searchParams.get('lanjut'));
      await goto(back ?? homeFor(updated.mode), { replaceState: true });
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('mode.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page">
  {#if me}
    <header>
      <h1>{t('mode.title')}</h1>
      <p class="muted">{t('mode.change_note')}</p>
    </header>

    <ul class="list-plain">
      {#each me.modes as mode (mode)}
        <li>
          <button class="option" type="button" disabled={busy} onclick={() => void choose(mode)}>
            <strong>{t(MODE_LABELS[mode].name)}</strong>
            <span class="muted">{t(MODE_LABELS[mode].hint)}</span>
          </button>
        </li>
      {/each}
    </ul>

    {#if error}
      <p class="banner danger" role="alert">{error}</p>
    {/if}
  {/if}
</main>
