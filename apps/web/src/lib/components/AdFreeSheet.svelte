<script lang="ts">
  /**
   * AdFreeSheet — the "Remove ads" sheet (scaffold only, NO payment).
   *
   * Logged-in users without an active subscription see the benefits + price
   * (₹29/month) and a DUMMY CTA: "Payment coming soon" (disabled button +
   * small note). Tapping it does nothing except show the note — NO order
   * creation, NO gateway call. The owner activates 30 days from
   * /admin/subscriptions to test ads-off today.
   *
   * Active subscription → the toggle is ON with "Active till <date>" (handled
   * in the settings page; this sheet is not opened for active subs).
   * Expired → "Renew" opens this same sheet (dummy CTA).
   */
  import { X, ShieldCheck, Ban, Zap } from 'lucide-svelte';

  let {
    open = false,
    onClose,
    expiresAt = null,
  }: {
    open?: boolean;
    onClose: () => void;
    expiresAt?: string | null;
  } = $props();

  let showNote = $state(false);
  $effect(() => { if (open) showNote = false; });

  function fmtDate(iso: string | null): string {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return iso; }
  }
</script>

{#if open}
  <div class="adfree-wrap" onclick={onClose}>
    <div class="adfree-bg"></div>
    <div class="adfree-sheet" onclick={(e) => e.stopPropagation()}>
      <div class="adfree-head">
        <div class="adfree-icon"><ShieldCheck size={20} /></div>
        <h3>Ad-free — ₹29/month</h3>
        <button type="button" class="adfree-close" onclick={onClose} aria-label="Close"><X size={16} /></button>
      </div>
      <div class="adfree-body">
        {#if expiresAt}
          <p class="adfree-expired">Your ad-free subscription expired. Renew to remove ads again.</p>
        {/if}
        <ul class="adfree-benefits">
          <li><Ban size={14} /> No ads on Discover, Detail and Hero</li>
          <li><Zap size={14} /> Uninterrupted browsing — never a sponsored card</li>
          <li><ShieldCheck size={14} /> Works across all your devices</li>
        </ul>
        <div class="adfree-price">
          <span class="price-amount">₹29</span>
          <span class="price-period">/month</span>
        </div>
        <button type="button" class="adfree-cta" disabled onclick={() => showNote = true}>
          Payment coming soon
        </button>
        {#if showNote}
          <p class="adfree-note">Payments aren't available yet. The team can activate a 30-day ad-free pass for you from the admin in the meantime.</p>
        {:else}
          <p class="adfree-note muted">Tap to see the note — no payment will be taken.</p>
        {/if}
        {#if expiresAt}
          <p class="adfree-expired-hint">Previous pass was active till {fmtDate(expiresAt)}.</p>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .adfree-wrap { position: fixed; inset: 0; z-index: 80; display: grid; place-items: center; padding: 16px; }
  .adfree-bg { position: absolute; inset: 0; background: rgba(6, 4, 3, 0.78); backdrop-filter: blur(4px); }
  .adfree-sheet { position: relative; width: min(420px, 100%); background: var(--color-surface, #14161c); border: 1px solid var(--color-border, rgba(255,255,255,0.1)); border-radius: 20px; overflow: hidden; box-shadow: 0 40px 90px -40px rgba(0,0,0,0.95); }
  .adfree-head { display: flex; align-items: center; gap: 12px; padding: 18px 20px; border-bottom: 1px solid var(--color-border, rgba(255,255,255,0.08)); }
  .adfree-icon { width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center; background: var(--color-primary-soft, rgba(245,165,36,0.15)); color: var(--color-primary, #f5a524); }
  .adfree-head h3 { flex: 1; margin: 0; font-size: 16px; font-weight: 650; color: var(--color-text, #fff); }
  .adfree-close { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: transparent; border: none; color: var(--color-text-muted, rgba(255,255,255,0.5)); cursor: pointer; }
  .adfree-close:hover { color: var(--color-text, #fff); }
  .adfree-body { padding: 20px; display: flex; flex-direction: column; gap: 16px; }
  .adfree-benefits { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .adfree-benefits li { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--color-text, rgba(255,255,255,0.85)); }
  .adfree-benefits li svg { color: var(--color-primary, #f5a524); flex-shrink: 0; }
  .adfree-price { display: flex; align-items: baseline; gap: 4px; justify-content: center; padding: 12px 0; }
  .price-amount { font-size: 32px; font-weight: 750; color: var(--color-text, #fff); }
  .price-period { font-size: 14px; color: var(--color-text-muted, rgba(255,255,255,0.5)); }
  .adfree-cta { width: 100%; height: 44px; border-radius: 12px; border: none; background: var(--color-primary, #f5a524); color: #1a1208; font: inherit; font-size: 14px; font-weight: 650; cursor: not-allowed; opacity: 0.55; }
  .adfree-note { font-size: 12px; color: var(--color-text-muted, rgba(255,255,255,0.55)); margin: 0; text-align: center; line-height: 1.5; }
  .adfree-note.muted { opacity: 0.6; }
  .adfree-expired { font-size: 13px; color: var(--color-warn, #fdba74); margin: 0; padding: 10px 12px; background: rgba(251,146,60,0.1); border-radius: 10px; }
  .adfree-expired-hint { font-size: 11px; color: var(--color-text-dim, rgba(255,255,255,0.4)); margin: 0; text-align: center; }
</style>
