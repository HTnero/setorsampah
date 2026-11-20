<script lang="ts">
  /**
   * Report a problem with a completed pickup (DISP-1, DISP-2): what went wrong and up to
   * 3 photos. The bank sampah answers, then the SetorSampah team decides.
   */
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { api, deviceId } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { compressPhoto, putImage } from '$lib/photo';

  const id = $derived(page.params.id ?? '');
  let reason = $state('');
  let files = $state<File[]>([]);
  let busy = $state(false);
  let error = $state<string | null>(null);

  function onPhotos(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    files = [...files, ...Array.from(input.files ?? [])].slice(0, 3);
    input.value = '';
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (reason.trim().length < 5) {
      error = t('dispute.reason_required');
      return;
    }
    busy = true;
    error = null;
    try {
      const opened = await api<{ id: string }>('POST', `/v1/pickups/${id}/disputes`, {
        reason: reason.trim(),
      });
      for (const file of files) {
        const blob = await compressPhoto(file);
        await putImage(`/v1/disputes/${opened.id}/photos`, blob, deviceId());
      }
      await goto(`/penjemputan/${id}`, { replaceState: true });
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{t('dispute.report')} · {t('app.name')}</title>
</svelte:head>

<main class="page stack">
  <a class="btn link" href="/penjemputan/{id}">{t('common.back')}</a>
  <h1>{t('dispute.report')}</h1>
  <p class="muted small">{t('dispute.report_intro')}</p>

  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  <form class="stack" onsubmit={submit}>
    <div class="field">
      <label for="reason">{t('dispute.reason')}</label>
      <textarea id="reason" rows="4" maxlength="1000" bind:value={reason}></textarea>
    </div>
    <div class="field">
      <label for="photos">{t('dispute.photos', { n: files.length })}</label>
      <input
        id="photos"
        type="file"
        accept="image/*"
        multiple
        disabled={busy || files.length >= 3}
        onchange={onPhotos}
      />
    </div>
    <button class="btn" type="submit" disabled={busy}>{t('dispute.send')}</button>
  </form>
</main>
