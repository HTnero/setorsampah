<script lang="ts">
  /** Platform admin: the waste catalogue shared by every bank sampah (PRICE-1). */
  import { onMount } from 'svelte';
  import { api } from '$lib/api';
  import { errorText } from '$lib/errors';
  import { t } from '$lib/i18n';

  interface Category {
    id: string;
    code: string;
    name: string;
    guidance: string | null;
    active: boolean;
  }

  let categories = $state<Category[]>([]);
  let code = $state('');
  let name = $state('');
  let guidance = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function load(): Promise<void> {
    categories = (await api<{ categories: Category[] }>('GET', '/v1/admin/categories')).categories;
  }

  onMount(() => {
    load().catch((err: unknown) => {
      error = errorText(err);
    });
  });

  async function run(action: () => Promise<void>): Promise<void> {
    busy = true;
    error = null;
    try {
      await action();
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  function add(event: SubmitEvent): void {
    event.preventDefault();
    void run(async () => {
      await api('POST', '/v1/admin/categories', {
        code: code.trim().toLowerCase(),
        name: name.trim(),
        guidance: guidance.trim() || null,
      });
      code = '';
      name = '';
      guidance = '';
    });
  }
</script>

<svelte:head>
  <title>{t('admincat.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide">
  <header class="top">
    <h1>{t('admincat.title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>
  {#if error}
    <p class="banner danger" role="alert">{error}</p>
  {/if}

  <ul class="list-plain">
    {#each categories as category (category.id)}
      <li class="card">
        <div class="top">
          <div>
            <strong>{category.name}</strong>
            <p class="muted small">
              {category.code}{category.guidance ? ` · ${category.guidance}` : ''}
            </p>
          </div>
          <label class="check">
            <input
              type="checkbox"
              checked={category.active}
              disabled={busy}
              onchange={(event) => {
                const active = event.currentTarget.checked;
                void run(async () => {
                  await api('PUT', `/v1/admin/categories/${category.id}`, { active });
                });
              }}
            />
            <span>{t('admincat.active')}</span>
          </label>
        </div>
      </li>
    {/each}
  </ul>

  <form class="card" onsubmit={add} novalidate>
    <h2>{t('admincat.add')}</h2>
    <div class="field">
      <label for="code">{t('admincat.code')}</label>
      <input id="code" type="text" maxlength="40" bind:value={code} />
      <span class="hint">{t('admincat.code_hint')}</span>
    </div>
    <div class="field">
      <label for="name">{t('admincat.name')}</label>
      <input id="name" type="text" maxlength="120" bind:value={name} />
    </div>
    <div class="field">
      <label for="guidance">{t('admincat.guidance')}</label>
      <textarea id="guidance" rows="2" maxlength="500" bind:value={guidance}></textarea>
    </div>
    <button class="btn" type="submit" disabled={busy || code.trim() === '' || name.trim() === ''}>
      {t('admincat.add')}
    </button>
  </form>
</main>
