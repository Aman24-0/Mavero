<script lang="ts">
  /**
   * Notification center (2026-12-02) — the bell in the mobile topbar and the
   * panel it opens.
   *
   * Behaviour the product asked for:
   *   * an admin broadcast lands in every user's panel;
   *   * a message the user has never seen opens the panel BY ITSELF when the app
   *     is opened, as a sheet (never a full page);
   *   * closing that sheet marks it SEEN — it stays in the panel;
   *   * "clear" removes it from that user's panel for good.
   *
   * State: signed-in users are persisted server-side (app_notification_state);
   * guests keep the same shape in localStorage, so the panel works signed-out
   * without inventing an identity.
   *
   * The panel is a sheet: backdrop, X, Escape, and it never blocks navigation.
   */
  import { onMount } from 'svelte';
  import { Bell, X, Megaphone, Info, AlertTriangle, ExternalLink, Trash2 } from 'lucide-svelte';

  type Item = {
    id: string;
    title: string;
    body: string;
    level: string;
    linkUrl: string | null;
    linkLabel: string | null;
    publishedAt: string;
    seen: boolean;
  };

  const GUEST_KEY = 'mavero:notif-state';
  const AUTO_KEY = 'mavero:notif-autoopened';

  let { authenticated = false }: { authenticated?: boolean } = $props();

  let items = $state<Item[]>([]);
  let open = $state(false);
  let loaded = $state(false);

  function guestState(): Record<string, 'seen' | 'dismissed'> {
    try {
      return JSON.parse(window.localStorage.getItem(GUEST_KEY) ?? '{}') as Record<string, 'seen' | 'dismissed'>;
    } catch {
      return {};
    }
  }

  function saveGuestState(next: Record<string, 'seen' | 'dismissed'>) {
    try {
      window.localStorage.setItem(GUEST_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }

  async function load() {
    try {
      const response = await fetch('/api/notifications', { headers: { accept: 'application/json' } });
      if (!response.ok) return;
      const payload = (await response.json()) as { items?: Item[] };
      const list = payload.items ?? [];
      if (authenticated) {
        items = list;
      } else {
        const local = guestState();
        items = list
          .filter((item) => local[item.id] !== 'dismissed')
          .map((item) => ({ ...item, seen: local[item.id] === 'seen' }));
      }
      loaded = true;
      maybeAutoOpen();
    } catch {
      /* analytics-grade: never break the app */
    }
  }

  /** Open the panel once per session when something has never been seen. */
  function maybeAutoOpen() {
    const unseen = items.filter((item) => !item.seen);
    if (unseen.length === 0) return;
    try {
      if (window.sessionStorage.getItem(AUTO_KEY) === '1') return;
      window.sessionStorage.setItem(AUTO_KEY, '1');
    } catch {
      /* ignore */
    }
    open = true;
    void markSeen(unseen);
  }

  async function markSeen(list: Item[]) {
    if (authenticated) {
      await Promise.all(
        list.map((item) =>
          fetch('/api/notifications/state', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: item.id, action: 'seen' }),
          }).catch(() => null),
        ),
      );
    } else {
      const local = guestState();
      for (const item of list) if (local[item.id] !== 'dismissed') local[item.id] = 'seen';
      saveGuestState(local);
    }
    items = items.map((item) => (list.some((entry) => entry.id === item.id) ? { ...item, seen: true } : item));
  }

  async function dismiss(item: Item) {
    items = items.filter((entry) => entry.id !== item.id);
    if (authenticated) {
      await fetch('/api/notifications/state', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: item.id, action: 'dismiss' }),
      }).catch(() => null);
    } else {
      const local = guestState();
      local[item.id] = 'dismissed';
      saveGuestState(local);
    }
  }

  async function clearAll() {
    const snapshot = [...items];
    items = [];
    if (authenticated) {
      await Promise.all(
        snapshot.map((item) =>
          fetch('/api/notifications/state', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: item.id, action: 'dismiss' }),
          }).catch(() => null),
        ),
      );
    } else {
      const local = guestState();
      for (const item of snapshot) local[item.id] = 'dismissed';
      saveGuestState(local);
    }
  }

  function toggle() {
    open = !open;
    if (open) void markSeen(items.filter((item) => !item.seen));
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') open = false;
  }

  const unread = $derived(items.filter((item) => !item.seen).length);

  function levelIcon(level: string) {
    return level === 'alert' ? AlertTriangle : level === 'update' ? Megaphone : Info;
  }

  function when(iso: string): string {
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.round(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.round(hours / 24);
    return days === 1 ? 'yesterday' : `${days}d ago`;
  }

  /**
   * Portal. The bell lives inside the sticky topbar, and that topbar uses
   * `backdrop-filter` — which makes it a CONTAINING BLOCK for `position: fixed`
   * descendants. That is why the sheet used to open "above the header" instead of
   * in front of the page. Moving the node to <body> restores viewport-relative
   * positioning, so the sheet is always anchored to the bottom and above
   * everything else.
   */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  onMount(() => {
    void load();
  });
</script>

<svelte:window onkeydown={onkeydown} />

<button type="button" class="notif-bell" aria-label={unread > 0 ? `Notifications (${unread} new)` : 'Notifications'} aria-expanded={open} onclick={toggle}>
  <Bell size={20} strokeWidth={unread > 0 ? 2.3 : 1.8} />
  {#if unread > 0}<span class="notif-dot" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>{/if}
</button>

{#if open}
  <div class="notif-portal" use:portal>
    <div class="notif-backdrop" role="presentation" onclick={() => (open = false)}></div>
    <section class="notif-sheet" role="dialog" aria-modal="true" aria-label="Notifications">
    <header class="notif-head">
      <h2>Notifications</h2>
      <div class="notif-head-actions">
        {#if items.length > 0}
          <button type="button" class="notif-clear" onclick={clearAll}>Clear all</button>
        {/if}
        <button type="button" class="notif-x" aria-label="Close notifications" onclick={() => (open = false)}>
          <X size={17} />
        </button>
      </div>
    </header>

    <div class="notif-list">
      {#if loaded && items.length === 0}
        <p class="notif-empty">No notifications yet. Updates and announcements will appear here.</p>
      {/if}
      {#each items as item (item.id)}
        {@const Icon = levelIcon(item.level)}
        <article class="notif-item" class:unread={!item.seen} data-level={item.level}>
          <span class="notif-icon"><Icon size={15} /></span>
          <div class="notif-copy">
            <div class="notif-title-row">
              <strong>{item.title}</strong>
              <time datetime={item.publishedAt}>{when(item.publishedAt)}</time>
            </div>
            <p>{item.body}</p>
            {#if item.linkUrl}
              <a class="notif-link" href={item.linkUrl} target={item.linkUrl.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer" onclick={() => (open = false)}>
                {item.linkLabel ?? 'Open'}
                <ExternalLink size={12} />
              </a>
            {/if}
          </div>
          <button type="button" class="notif-dismiss" aria-label={`Clear ${item.title}`} onclick={() => dismiss(item)}>
            <Trash2 size={14} />
          </button>
        </article>
      {/each}
    </div>
    </section>
  </div>
{/if}

<style>
  .notif-bell {
    position: relative; display: grid; place-items: center; width: 40px; height: 40px;
    border: 1px solid rgba(255, 255, 255, .12); border-radius: 12px;
    background: rgba(255, 255, 255, .05); color: #e9e9e9; cursor: pointer;
  }
  .notif-bell:hover { background: rgba(255, 255, 255, .1); }
  .notif-dot {
    position: absolute; top: -5px; right: -5px; min-width: 17px; height: 17px; padding: 0 4px;
    display: grid; place-items: center; border-radius: 9px; background: #f5b942; color: #1a1405;
    font-size: .55rem; font-weight: 800; line-height: 1;
  }

  .notif-portal { position: static; }
  .notif-backdrop { position: fixed; inset: 0; z-index: 200; background: rgba(0, 0, 0, .55); }
  .notif-sheet {
    position: fixed; z-index: 201; left: 50%; transform: translateX(-50%);
    bottom: calc(18px + env(safe-area-inset-bottom, 0px));
    width: min(460px, calc(100vw - 20px)); max-height: min(72vh, 560px);
    display: flex; flex-direction: column;
    border: 1px solid rgba(255, 255, 255, .12); border-radius: 20px;
    background: linear-gradient(180deg, rgba(24, 24, 28, .99), rgba(14, 14, 16, .99));
    box-shadow: 0 24px 60px rgba(0, 0, 0, .66);
    animation: nf-in 220ms cubic-bezier(.22, .8, .3, 1);
  }
  @keyframes nf-in { from { opacity: 0; transform: translate(-50%, 14px); } to { opacity: 1; transform: translate(-50%, 0); } }
  @media (prefers-reduced-motion: reduce) { .notif-sheet { animation: none; } }

  .notif-head {
    display: flex; align-items: center; justify-content: space-between;
    padding: 14px 14px 10px 16px; border-bottom: 1px solid rgba(255, 255, 255, .08);
  }
  .notif-head h2 { margin: 0; font-size: .92rem; font-weight: 780; }
  .notif-head-actions { display: flex; align-items: center; gap: 8px; }
  .notif-clear {
    border: 0; background: none; color: #f5b942; font-size: .64rem; font-weight: 750;
    cursor: pointer; padding: 6px 8px; border-radius: 8px;
  }
  .notif-clear:hover { background: rgba(245, 185, 66, .12); }
  .notif-x {
    display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 50%;
    background: rgba(255, 255, 255, .07); color: #cfcfcf; cursor: pointer;
  }
  .notif-x:hover { background: rgba(255, 255, 255, .14); color: #fff; }

  .notif-list { overflow-y: auto; padding: 8px; display: grid; gap: 6px; }
  .notif-empty { margin: 0; padding: 26px 16px; color: #8a8a8a; font-size: .7rem; text-align: center; line-height: 1.6; }

  .notif-item {
    position: relative; display: flex; gap: 10px; padding: 11px 12px; border-radius: 12px;
    background: rgba(255, 255, 255, .03); border: 1px solid rgba(255, 255, 255, .06);
  }
  .notif-item.unread { border-color: rgba(245, 185, 66, .3); background: rgba(245, 185, 66, .06); }
  .notif-item[data-level='alert'] .notif-icon { color: #ff8a8a; background: rgba(255, 138, 138, .12); }
  .notif-icon {
    display: grid; place-items: center; width: 30px; height: 30px; flex: 0 0 30px;
    border-radius: 9px; background: rgba(245, 185, 66, .12); color: #f5b942;
  }
  .notif-copy { display: grid; gap: 3px; min-width: 0; }
  .notif-title-row { display: flex; align-items: baseline; gap: 8px; }
  .notif-title-row strong { font-size: .74rem; font-weight: 750; }
  .notif-title-row time { color: #7d7d7d; font-size: .58rem; white-space: nowrap; }
  .notif-copy p { margin: 0; color: #a8a8a8; font-size: .66rem; line-height: 1.5; }
  .notif-link {
    display: inline-flex; align-items: center; gap: 4px; margin-top: 2px;
    color: #f5b942; font-size: .62rem; font-weight: 700; text-decoration: none;
  }
  .notif-link:hover { text-decoration: underline; }
  .notif-dismiss {
    margin-left: auto; align-self: flex-start; display: grid; place-items: center;
    width: 26px; height: 26px; border: 0; border-radius: 7px; background: none;
    color: #6f6f6f; cursor: pointer; flex: 0 0 auto;
  }
  .notif-dismiss:hover { color: #ff8a8a; background: rgba(255, 138, 138, .1); }
</style>
