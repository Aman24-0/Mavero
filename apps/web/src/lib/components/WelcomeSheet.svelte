<script lang="ts">
  /**
   * First-visit welcome sheet (2026-12-02).
   *
   * GOAL: turn an anonymous visitor into a registered one. A guest sees this
   * ONCE, on their first visit, as a compact bottom sheet — never a full page.
   *
   *   - welcome message + why an account matters (progress + cross-device sync)
   *   - primary action → /auth/sign-up
   *   - secondary → the Telegram channel (more updates)
   *   - an explicit close control, so it is always dismissible
   *
   * Contracts:
   *   ONCE      — a localStorage flag is set when the sheet is SHOWN, so an
   *               ignored visit never brings it back.
   *   GUEST     — the parent only renders it when there is no session.
   *   A11Y      — role=dialog + aria-modal, Escape closes, focus moves to the
   *               primary action on open.
   *   NON-BLOCKING — backdrop click closes.
   */
  import { onMount } from 'svelte';
  import { X, UserPlus, Send, Bookmark, MonitorSmartphone } from 'lucide-svelte';
  import { goto } from '$app/navigation';

  let { telegramUrl = null, onclose }: { telegramUrl?: string | null; onclose?: () => void } = $props();

  const SEEN_KEY = 'mavero:welcome-seen';

  let open = $state(false);
  let primary: HTMLButtonElement | null = $state(null);

  onMount(() => {
    let seen = false;
    try {
      seen = window.localStorage.getItem(SEEN_KEY) === '1';
    } catch {
      /* storage unavailable → treat as not seen */
    }
    if (seen) return;

    // Defer a beat so the first paint (hero image) is not competing with it.
    const timer = setTimeout(() => {
      // Mark on SHOW, not on close: this is a one-time impression.
      try {
        window.localStorage.setItem(SEEN_KEY, '1');
      } catch {
        /* ignore */
      }
      open = true;
      primary?.focus?.();
    }, 900);
    return () => clearTimeout(timer);
  });

  function close() {
    open = false;
    onclose?.();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') close();
  }

  function startSignup() {
    close();
    void goto('/auth/sign-up?next=%2Fmy-list');
  }
</script>

<svelte:window onkeydown={onkeydown} />

{#if open}
  <div class="ws-backdrop" role="presentation" onclick={close}></div>
  <section class="ws-sheet" role="dialog" aria-modal="true" aria-labelledby="ws-title" aria-describedby="ws-body">
    <button type="button" class="ws-close" aria-label="Close welcome" onclick={close}>
      <X size={18} />
    </button>

    <p class="ws-eyebrow">Welcome</p>
    <h2 id="ws-title">Welcome to MAVERO</h2>
    <p id="ws-body" class="ws-body">
      Create a free account to save your watch progress and pick up exactly where you left off — on any device.
    </p>

    <ul class="ws-points">
      <li><Bookmark size={15} /><span>Your list, favourites and history saved</span></li>
      <li><MonitorSmartphone size={15} /><span>Progress synced across phone, tablet and desktop</span></li>
    </ul>

    <button type="button" class="ws-primary" bind:this={primary} onclick={startSignup}>
      <UserPlus size={17} />
      Create free account
    </button>

    {#if telegramUrl}
      <a class="ws-telegram" href={telegramUrl} target="_blank" rel="noopener noreferrer" onclick={close}>
        <Send size={15} />
        Join our Telegram channel for updates
      </a>
    {/if}

    <button type="button" class="ws-later" onclick={close}>Maybe later</button>
  </section>
{/if}

<style>
  .ws-backdrop { position: fixed; inset: 0; z-index: 90; background: rgba(0, 0, 0, .62); backdrop-filter: blur(2px); }
  .ws-sheet {
    position: fixed; z-index: 91; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom, 0px));
    transform: translateX(-50%);
    width: min(440px, calc(100vw - 24px));
    display: grid; gap: 10px; padding: 22px 20px 18px;
    border: 1px solid rgba(255, 255, 255, .12); border-radius: 22px;
    background: linear-gradient(180deg, rgba(26, 26, 30, .98), rgba(16, 16, 18, .99));
    box-shadow: 0 26px 60px rgba(0, 0, 0, .66);
    animation: ws-in 260ms cubic-bezier(.22, .8, .3, 1);
  }
  @keyframes ws-in { from { opacity: 0; transform: translate(-50%, 18px); } to { opacity: 1; transform: translate(-50%, 0); } }
  @media (prefers-reduced-motion: reduce) { .ws-sheet { animation: none; } }

  .ws-close {
    position: absolute; top: 12px; right: 12px; display: grid; place-items: center;
    width: 32px; height: 32px; border: 0; border-radius: 50%;
    background: rgba(255, 255, 255, .08); color: #d4d4d4; cursor: pointer;
  }
  .ws-close:hover { background: rgba(255, 255, 255, .14); color: #fff; }

  .ws-eyebrow { margin: 0; color: #f5b942; font-size: .56rem; font-weight: 800; letter-spacing: 1.8px; text-transform: uppercase; }
  h2 { margin: 0; font-size: 1.22rem; font-weight: 800; letter-spacing: -.02em; }
  .ws-body { margin: 0; color: #a1a1a1; font-size: .74rem; line-height: 1.55; }

  .ws-points { display: grid; gap: 7px; margin: 2px 0 4px; padding: 0; list-style: none; }
  .ws-points li { display: flex; align-items: center; gap: 8px; color: #cfcfcf; font-size: .7rem; }
  .ws-points :global(svg) { color: #f5b942; flex: 0 0 auto; }

  .ws-primary {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    width: 100%; padding: 13px 16px; border: 0; border-radius: 13px;
    background: #fff; color: #111; font-size: .8rem; font-weight: 800; cursor: pointer;
    transition: transform 140ms ease, background 140ms ease;
  }
  .ws-primary:hover { background: #f0f0f0; transform: translateY(-1px); }

  .ws-telegram {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    padding: 11px 14px; border: 1px solid rgba(255, 255, 255, .14); border-radius: 12px;
    color: #e6e6e6; font-size: .72rem; font-weight: 650; text-decoration: none;
    background: rgba(255, 255, 255, .04);
  }
  .ws-telegram:hover { background: rgba(255, 255, 255, .09); }

  .ws-later {
    justify-self: center; margin-top: 2px; padding: 6px 10px; border: 0;
    background: none; color: #7d7d7d; font-size: .66rem; font-weight: 650; cursor: pointer;
  }
  .ws-later:hover { color: #bdbdbd; }
</style>
