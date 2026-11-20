<script lang="ts">
  /**
   * Find any user, see their balances, ledger, pickups and payouts (ADM-2), suspend or
   * reinstate them (AUTH-12), and post a balance adjustment with a reason and a
   * reference (BAL-5, PRD 8.7).
   */
  import { goto } from '$app/navigation';
  import { api } from '$lib/api';
  import { formatRupiah } from '$lib/booking';
  import { clockTime, errorText } from '$lib/errors';
  import { t } from '$lib/i18n';
  import { ENTRY_LABEL, parseSignedRupiah, shortDate } from '$lib/payouts';
  import { session } from '$lib/session.svelte';

  $effect(() => {
    if (session.me && session.me.mode !== 'admin') void goto('/admin', { replaceState: true });
  });

  interface Found {
    users: Array<{
      id: string;
      name: string;
      phoneMasked: string | null;
      email: string | null;
      status: string;
      roles: string[];
    }>;
    pickups: Array<{ id: string; status: string; bankSampahName: string; createdAt: string }>;
    payouts: Array<{ id: string; status: string; amount: number; depositorId: string }>;
  }

  interface Detail {
    user: {
      id: string;
      name: string;
      phoneMasked: string | null;
      email: string | null;
      status: string;
      isDepositor: boolean;
      dateOfBirth: string | null;
      createdAt: string;
    };
    staff: Array<{ role: string; bankSampah: { id: string; name: string }; active: boolean }>;
    balances: Array<{
      accountId: string;
      bankSampah: { id: string; name: string };
      available: number;
      reserved: number;
      owed: number;
    }>;
    entries: Array<{
      id: number;
      bankSampahId: string;
      type: string;
      bucket: string;
      amount: number;
      balanceAfter: number;
      reason: string | null;
      createdAt: string;
    }>;
    pickups: Array<{
      id: string;
      status: string;
      bankSampahName: string;
      net: number | null;
      createdAt: string;
    }>;
    payouts: Array<{
      id: string;
      status: string;
      amount: number;
      method: string;
      createdAt: string;
    }>;
    flags: Array<{ id: string; kind: string; status: string; createdAt: string }>;
  }

  let query = $state('');
  let found = $state<Found | null>(null);
  let detail = $state<Detail | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

  // Suspension and adjustment forms.
  let suspendReason = $state('');
  let adjustBank = $state('');
  let adjustAmount = $state('');
  let adjustReason = $state('');
  let adjustRef = $state('');

  const amount = $derived(parseSignedRupiah(adjustAmount));
  const references = $derived(
    detail
      ? [
          ...detail.pickups.map((p) => ({
            value: `pickup:${p.id}`,
            label: `${t('dispute.subject_pickup')} · ${shortDate(p.createdAt)} · ${p.bankSampahName}`,
          })),
          ...detail.payouts.map((p) => ({
            value: `payout:${p.id}`,
            label: `${t('dispute.subject_payout')} · ${shortDate(p.createdAt)} · ${formatRupiah(p.amount)}`,
          })),
        ]
      : [],
  );

  async function search(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    error = null;
    detail = null;
    try {
      found = await api<Found>('GET', `/v1/admin/search?q=${encodeURIComponent(query.trim())}`);
    } catch (err) {
      error = errorText(err);
    }
  }

  async function open(id: string): Promise<void> {
    error = null;
    notice = null;
    try {
      detail = await api<Detail>('GET', `/v1/admin/users/${id}`);
      adjustBank = detail.balances[0]?.bankSampah.id ?? '';
      adjustAmount = '';
      adjustReason = '';
      adjustRef = '';
      suspendReason = '';
    } catch (err) {
      error = errorText(err);
    }
  }

  async function run(fn: () => Promise<unknown>, done: string): Promise<void> {
    if (!detail) return;
    const id = detail.user.id;
    busy = true;
    error = null;
    notice = null;
    try {
      await fn();
      notice = done;
      await open(id);
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  function suspend(): void {
    const user = detail?.user;
    if (!user) return;
    void run(
      () => api('POST', `/v1/admin/users/${user.id}/suspend`, { reason: suspendReason.trim() }),
      t('adminuser.suspended'),
    );
  }

  function reinstate(): void {
    const user = detail?.user;
    if (!user) return;
    void run(() => api('POST', `/v1/admin/users/${user.id}/reinstate`), t('adminuser.reinstated'));
  }

  function adjust(event: SubmitEvent): void {
    event.preventDefault();
    const user = detail?.user;
    const [type, id] = adjustRef.split(':');
    if (!user || amount === null || !type || !id) return;
    void run(
      () =>
        api('POST', '/v1/admin/adjustments', {
          depositorId: user.id,
          bankSampahId: adjustBank,
          amount,
          reason: adjustReason.trim(),
          reference: { type, id },
        }),
      t('adminuser.adjusted'),
    );
  }
</script>

<svelte:head>
  <title>{t('adminuser.title')} · {t('app.name')}</title>
</svelte:head>

<main class="page wide stack">
  <header class="top">
    <h1>{t('adminuser.title')}</h1>
    <a class="btn link" href="/admin">{t('admin.dashboard')}</a>
  </header>

  <form class="row-fields" onsubmit={search}>
    <div class="field">
      <label for="q">{t('adminuser.search')}</label>
      <input id="q" type="search" bind:value={query} placeholder={t('adminuser.search_hint')} />
    </div>
    <button class="btn inline" type="submit" disabled={query.trim().length < 2}
      >{t('adminuser.find')}</button
    >
  </form>

  {#if notice}<p class="banner success" role="status">{notice}</p>{/if}
  {#if error}<p class="banner danger" role="alert">{error}</p>{/if}

  {#if detail}
    <section class="card stack">
      <div class="top">
        <h2>{detail.user.name}</h2>
        <span class="chip {detail.user.status === 'suspended' ? 'danger' : ''}"
          >{detail.user.status}</span
        >
      </div>
      <p class="small">
        {detail.user.phoneMasked ?? detail.user.email ?? ''} · {t('adminuser.joined', {
          date: shortDate(detail.user.createdAt),
        })}
        {#each detail.staff as m (m.bankSampah.id + m.role)}
          · {m.role} {m.bankSampah.name}{m.active ? '' : ` (${t('adminuser.inactive')})`}
        {/each}
      </p>
      {#if detail.flags.length > 0}
        <p class="banner warning small">
          {t('adminuser.flags', { n: detail.flags.filter((f) => f.status === 'open').length })}
          <a href="/admin/fraud">{t('adminfraud.title')}</a>
        </p>
      {/if}

      {#if detail.user.status === 'suspended'}
        <button class="btn secondary" type="button" disabled={busy} onclick={reinstate}
          >{t('adminuser.reinstate')}</button
        >
      {:else if detail.user.status !== 'deleted'}
        <div class="field">
          <label for="suspend-reason">{t('adminuser.suspend_reason')}</label>
          <input id="suspend-reason" type="text" maxlength="300" bind:value={suspendReason} />
        </div>
        <button
          class="btn danger"
          type="button"
          disabled={busy || suspendReason.trim().length < 3}
          onclick={suspend}>{t('adminuser.suspend')}</button
        >
      {/if}
    </section>

    {#if detail.balances.length > 0}
      <section class="card stack" aria-labelledby="balances-title">
        <h2 id="balances-title">{t('saldo.title')}</h2>
        <ul class="list-plain">
          {#each detail.balances as b (b.accountId)}
            <li class="top">
              <span>{b.bankSampah.name}</span>
              <span class="tabular small">
                {formatRupiah(b.available)}{b.reserved > 0
                  ? ` · ${t('adminuser.reserved', { amount: formatRupiah(b.reserved) })}`
                  : ''}{b.owed > 0
                  ? ` · ${t('adminuser.owed', { amount: formatRupiah(b.owed) })}`
                  : ''}
              </span>
            </li>
          {/each}
        </ul>

        <form class="stack" onsubmit={adjust}>
          <h3>{t('adminuser.adjust_title')}</h3>
          <div class="field">
            <label for="adjust-bank">{t('adminuser.bank')}</label>
            <select id="adjust-bank" bind:value={adjustBank}>
              {#each detail.balances as b (b.accountId)}
                <option value={b.bankSampah.id}>{b.bankSampah.name}</option>
              {/each}
            </select>
          </div>
          <div class="field">
            <label for="adjust-amount">{t('admindispute.adjustment')}</label>
            <input id="adjust-amount" type="text" inputmode="numeric" bind:value={adjustAmount} />
            <p class="muted small">{t('admindispute.adjustment_hint')}</p>
          </div>
          <div class="field">
            <label for="adjust-ref">{t('adminuser.reference')}</label>
            <select id="adjust-ref" bind:value={adjustRef}>
              <option value="">{t('adminuser.reference_pick')}</option>
              {#each references as ref (ref.value)}
                <option value={ref.value}>{ref.label}</option>
              {/each}
            </select>
          </div>
          <div class="field">
            <label for="adjust-reason">{t('admindispute.reason')}</label>
            <textarea id="adjust-reason" rows="2" maxlength="500" bind:value={adjustReason}
            ></textarea>
          </div>
          <button
            class="btn"
            type="submit"
            disabled={busy || amount === null || !adjustRef || adjustReason.trim().length < 5}
            >{t('adminuser.adjust')}</button
          >
        </form>
      </section>
    {/if}

    {#if detail.entries.length > 0}
      <section class="card" aria-labelledby="ledger-title">
        <h2 id="ledger-title">{t('saldo.history')}</h2>
        <ul class="list-plain small">
          {#each detail.entries as e (e.id)}
            <li class="top">
              <span>
                {ENTRY_LABEL[e.type] ? t(ENTRY_LABEL[e.type]!) : e.type} ({e.bucket}) ·
                {shortDate(e.createdAt)}
                {clockTime(e.createdAt)}{e.reason ? ` · ${e.reason}` : ''}
              </span>
              <span class="tabular"
                >{e.amount > 0 ? '+' : ''}{formatRupiah(e.amount)} → {formatRupiah(
                  e.balanceAfter,
                )}</span
              >
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if detail.pickups.length > 0 || detail.payouts.length > 0}
      <section class="card" aria-labelledby="activity-title">
        <h2 id="activity-title">{t('adminuser.activity')}</h2>
        <ul class="list-plain small">
          {#each detail.pickups as p (p.id)}
            <li>
              {t('dispute.subject_pickup')} · {p.status} · {p.bankSampahName} · {shortDate(
                p.createdAt,
              )}
            </li>
          {/each}
          {#each detail.payouts as p (p.id)}
            <li>
              {t('dispute.subject_payout')} · {p.status} · {formatRupiah(p.amount)} · {shortDate(
                p.createdAt,
              )}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <button class="btn secondary" type="button" onclick={() => (detail = null)}
      >{t('common.back')}</button
    >
  {:else if found}
    {#if found.users.length === 0 && found.pickups.length === 0 && found.payouts.length === 0}
      <p class="muted">{t('adminuser.none')}</p>
    {/if}
    <ul class="list-plain">
      {#each found.users as user (user.id)}
        <li>
          <button class="option" type="button" onclick={() => void open(user.id)}>
            <span class="top">
              <strong>{user.name}</strong>
              <span class="small">{user.roles.join(', ')}</span>
            </span>
            <span class="small muted">{user.phoneMasked ?? user.email ?? ''} · {user.status}</span>
          </button>
        </li>
      {/each}
      {#each found.payouts as payout (payout.id)}
        <li>
          <button class="option" type="button" onclick={() => void open(payout.depositorId)}>
            <strong>{t('dispute.subject_payout')} · {formatRupiah(payout.amount)}</strong>
            <span class="small muted">{payout.status}</span>
          </button>
        </li>
      {/each}
      {#each found.pickups as pickup (pickup.id)}
        <li class="card small">
          {t('dispute.subject_pickup')} · {pickup.status} · {pickup.bankSampahName} · {shortDate(
            pickup.createdAt,
          )}
        </li>
      {/each}
    </ul>
  {/if}
</main>
