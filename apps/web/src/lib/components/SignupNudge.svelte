<script lang="ts">
  /**
   * Guest sign-up nudge (2026-12-02).
   *
   * A slim banner that sits ABOVE the bottom nav pill and points at the Account
   * tab, shown to signed-out visitors at most ONCE PER 24 HOURS.
   *
   * Contracts:
   *   THROTTLE — localStorage timestamp; the parent may render it every load,
   *              the component decides whether this load is eligible.
   *   GUEST    — the parent renders it only when there is no session.
   *   DISMISS  — the X writes the same timestamp, so a dismissal also counts as
   *              the day's impression (no nagging on every navigation).
   *   QUIET    — hidden on /auth/*, /admin/* and the player (/watch), where it
   *              would cover controls.
   */
  import { onMount } from 'svelte';
  import { X, ArrowDownRight } from 'lucide-svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';

  const KEY = 'mavero:signup-nudge-at';
  const DAY_MS = 24 * 60 * 60 * 1000;

  let visible = $state(false);

  const hiddenHere = $derived(
    page.url.pathname.startsWith('/auth') ||
      page.url.pathname.startsWith('/admin') ||
      page.url.pathname.startsWith('/watch'),
  );

  onMount(() => {
    if (hiddenHere) return;
    try {
      const last = Number(window.localStorage.getItem(KEY) ?? 0);
      if (Number.isFinite(last) && Date.now() - last < DAY_MS) return;
      // Small delay so it does not fight the first paint.
      const timer = setTimeout(() => (visible = true), 1400);
      return () => clearTimeout(timer);
    } catch {
      return;
    }
  });

  function stamp() {
    try {
      window.localStorage.setItem(KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  }

  function dismiss() {
    visible = false;
    stamp();
  }

  function signup() {
    stamp();
    visible = false;
    void goto('/auth/sign-up');
  }
</script>

{#if visible && !hiddenHere}
  <aside class="nudge" aria-label="Sign up prompt">
    <button type="button" class="nudge-main" onclick={signup}>
      <span class="nudge-copy">
        <strong>Set up your account</strong>
        <span>Save and sync progress &amp; history across devices</span>
      </span>
      <span class="nudge-arrow" aria-hidden="true"><ArrowDownRight size={16} /></span>
    </button>
    <button type="button" class="nudge-close" aria-label="Dismiss" onclick={dismiss}>
      <X size={15} />
    </button>
  </aside>
{/if}

<style>
  .nudge {
    position: fixed; z-index: 55; left: 50%; transform: translateX(-50%);
    /* Sits just above the bottom nav pill (same lift the toast uses). */
    bottom: calc(var(--pl-toast-lift, 96px) + 6px);
    width: min(420px, calc(100vw - 24px));
    display: flex; align-items: stretch; gap: 2px;
    border: 1px solid rgba(245, 185, 66, .32); border-radius: 14px;
    background: linear-gradient(180deg, rgba(32, 28, 18, .97), rgba(22, 20, 14, .98));
    box-shadow: 0 14px 34px rgba(0, 0, 0, .5);
    animation: nudge-in 240ms cubic-bezier(.22, .8, .3, 1);
  }
  @keyframes nudge-in { from { opacity: 0; transform: translate(-50%, 10px); } to { opacity: 1; transform: translate(-50%, 0); } }
  @media (prefers-reduced-motion: reduce) { .nudge { animation: none; } }

  .nudge-main {
    flex: 1; display: flex; align-items: center; gap: 10px; padding: 10px 6px 10px 13px;
    border: 0; background: none; color: inherit; text-align: left; cursor: pointer;
  }
  .nudge-copy { display: grid; gap: 1px; min-width: 0; }
  .nudge-copy strong { font-size: .72rem; font-weight: 750; color: #fdf3dc; }
  .nudge-copy span { color: #b8a97f; font-size: .62rem; line-height: 1.35; }

  .nudge-arrow { display: grid; place-items: center; color: #f5b942; margin-left: auto; padding-left: 4px; }

  .nudge-close {
    display: grid; place-items: center; width: 34px; border: 0; background: none;
    color: #8a7f63; cursor: pointer; border-radius: 0 13px 13px 0;
  }
  .nudge-close:hover { color: #f0e6cf; background: rgba(255, 255, 255, .05); }

  /* Desktop uses the side rail; the pill is not at the bottom there. */
  @media (min-width: 1025px) { .nudge { display: none; } }
</style>
