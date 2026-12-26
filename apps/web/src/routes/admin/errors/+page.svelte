<script lang="ts">
  /**
   * Admin — Errors (TASK B, 2026-12-26).
   * The latest playback failure reports with their diagnostics JSON
   * (console / network / engine). Uses the shell's header — no duplicate
   * eyebrow/title. All tokens are mav-* (warm amber).
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import { RefreshCw } from 'lucide-svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  type DiagEntry = Record<string, unknown>;
  type Diagnostics = { console?: DiagEntry[]; network?: DiagEntry[]; engine?: DiagEntry[] };
  type Report = {
    at: number;
    stage: string;
    title: string;
    source: string;
    server: string;
    errorCode: string;
    errorMessage: string;
    elapsedMs: number;
    diagnostics?: Diagnostics;
  };

  let expanded = $state<string | null>(null);

  function toggle(key: string): void {
    expanded = expanded === key ? null : key;
  }

  function formatTime(at: number): string {
    try {
      return new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return String(at);
    }
  }

  /** The compact one-line reason: the taxonomy the Telegram alert shows. */
  function reasonOf(report: Report): string {
    const hay = `${report.errorCode} ${report.errorMessage}`.toLowerCase();
    if (hay.includes('timeout') || hay.includes('timed out') || report.stage === 'timeout' || report.stage === 'stall-recovery') return 'timeout';
    if (report.stage === 'embed-load') return 'embed-crash';
    if (hay.includes('403') || hay.includes('forbidden') || hay.includes('blocked')) return 'upstream-403';
    if (report.stage === 'resolve') return 'no-sources';
    if (hay.includes('decrypt')) return 'decrypt-failed';
    return 'unknown';
  }

  function diagCounts(diagnostics: Diagnostics | undefined): string {
    if (!diagnostics) return 'no diagnostics attached';
    return `${diagnostics.console?.length ?? 0} console · ${diagnostics.network?.length ?? 0} network · ${diagnostics.engine?.length ?? 0} engine`;
  }

  function diagRows(diagnostics: Diagnostics | undefined, kind: 'console' | 'network' | 'engine'): Array<{ text: string; status?: unknown }> {
    const list = diagnostics?.[kind] ?? [];
    return list.map((entry) => {
      if (kind === 'console') return { text: `${String(entry.message ?? '')}${entry.source ? ` (${String(entry.source)})` : ''}` };
      if (kind === 'network') return { text: `${String(entry.method ?? 'GET')} ${String(entry.url ?? '')}`, status: entry.status };
      return { text: `${String(entry.engine ?? '')} ${String(entry.type ?? '')}${entry.host ? ` — ${String(entry.host)}` : ''}${entry.httpStatus ? ` HTTP ${String(entry.httpStatus)}` : ''}`, status: entry.httpStatus };
    });
  }
</script>

<AdminAppShell active="errors">
  <div class="mav-page-bar">
    <p class="mav-lead">
      The latest playback failure reports — the same evidence the Telegram alert carries, with the
      player session's console, network and engine diagnostics attached. Newest first.
    </p>
    <span class="mav-chip">{data.reports.length} report{data.reports.length === 1 ? '' : 's'} (latest 20 kept)</span>
  </div>

  {#if data.reports.length === 0}
    <div class="mav-card">
      <p class="mav-empty">No playback failure reports captured yet. Reports appear here the moment a player session fails and reports itself (the same moment the Telegram alert fires).</p>
    </div>
  {:else}
    <div class="mav-grid">
      {#each data.reports as report, index (report.at + ':' + index)}
        <div class="mav-card error-card">
          <div class="error-head">
            <div class="error-copy">
              <div class="error-title">{report.title}</div>
              <div class="error-meta">
                <span class="pill pill-stage">{report.stage}</span>
                <span class="pill">{reasonOf(report)}</span>
                {#if report.errorCode}<span class="pill">{report.errorCode}</span>{/if}
                {#if report.elapsedMs > 0}<span class="pill">{report.elapsedMs}ms</span>{/if}
              </div>
              <div class="error-sub">
                {formatTime(report.at)} · source <code>{report.source}</code> · server <code>{report.server}</code>
              </div>
            </div>
            <button class="diag-toggle" type="button" aria-expanded={expanded === String(index)} aria-label={expanded === String(index) ? 'Hide diagnostics' : 'Show diagnostics'} onclick={() => toggle(String(index))}>
              <RefreshCw size={15} />
            </button>
          </div>
          {#if report.errorMessage}
            <p class="error-message">{report.errorMessage}</p>
          {/if}
          {#if expanded === String(index)}
            <div class="diag">
              <div class="diag-counts">{diagCounts(report.diagnostics)}</div>
              {#if report.diagnostics}
                {#if diagRows(report.diagnostics, 'engine').length}
                  <div class="diag-section">Engine</div>
                  {#each diagRows(report.diagnostics, 'engine') as row}
                    <div class="diag-row"><span class="diag-kind eng">{row.text}</span></div>
                  {/each}
                {/if}
                {#if diagRows(report.diagnostics, 'network').length}
                  <div class="diag-section">Network</div>
                  {#each diagRows(report.diagnostics, 'network') as row}
                    <div class="diag-row"><span class="diag-kind net">{row.text}</span>{#if row.status !== undefined}<span class="pill">{String(row.status)}</span>{/if}</div>
                  {/each}
                {/if}
                {#if diagRows(report.diagnostics, 'console').length}
                  <div class="diag-section">Console</div>
                  {#each diagRows(report.diagnostics, 'console') as row}
                    <div class="diag-row"><span class="diag-kind con">{row.text}</span></div>
                  {/each}
                {/if}
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</AdminAppShell>

<style>
  .mav-page-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .mav-chip {
    font-size: 0.72rem; font-weight: 700; letter-spacing: 0.04em;
    background: rgba(255, 246, 235, 0.08); border: 1px solid rgba(255, 246, 235, 0.14);
    color: var(--a2-text-dim, #d8cfc2); border-radius: 999px; padding: 5px 12px;
  }
  .mav-empty { color: var(--a2-text-dim, #d8cfc2); font-size: 0.85rem; line-height: 1.6; margin: 0; }
  .error-card { display: flex; flex-direction: column; gap: 8px; }
  .error-head { display: flex; align-items: flex-start; gap: 10px; }
  .error-copy { min-width: 0; flex: 1 1 auto; }
  .error-title { font-weight: 700; color: var(--a2-text, #fff3e8); font-size: 0.95rem; overflow-wrap: anywhere; }
  .error-meta { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
  .pill {
    font-size: 0.62rem; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase;
    background: rgba(255, 246, 235, 0.07); border: 1px solid rgba(255, 246, 235, 0.14);
    color: var(--a2-text-dim, #d8cfc2); border-radius: 999px; padding: 3px 9px;
  }
  .pill-stage { color: #ffb26b; border-color: rgba(255, 178, 107, 0.35); background: rgba(255, 178, 107, 0.08); }
  .error-sub { margin-top: 6px; font-size: 0.72rem; color: var(--a2-text-dim, #d8cfc2); }
  .error-sub code { font-size: 0.72rem; color: var(--a2-text, #fff3e8); overflow-wrap: anywhere; }
  .error-message { margin: 0; font-size: 0.78rem; line-height: 1.55; color: var(--a2-text, #fff3e8); opacity: 0.85; overflow-wrap: anywhere; }
  .diag-toggle {
    flex: 0 0 auto; display: inline-grid; place-items: center; width: 34px; height: 34px;
    border: 1px solid rgba(255, 246, 235, 0.16); border-radius: 9px; background: rgba(255, 246, 235, 0.05);
    color: var(--a2-text-dim, #d8cfc2); cursor: pointer;
  }
  .diag-toggle:hover { background: rgba(255, 178, 107, 0.12); color: #ffb26b; }

  .diag { border-top: 1px solid rgba(255, 246, 235, 0.1); padding-top: 8px; display: flex; flex-direction: column; gap: 4px; }
  .diag-counts { font-size: 0.66rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--a2-text-dim, #d8cfc2); }
  .diag-section { font-size: 0.6rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #ffb26b; margin-top: 6px; }
  .diag-row { display: flex; align-items: baseline; gap: 8px; font-size: 0.7rem; color: var(--a2-text, #fff3e8); opacity: 0.9; }
  .diag-kind { overflow-wrap: anywhere; }
  .diag-kind.eng { color: #ffcf9e; }
  .diag-kind.net { color: var(--a2-text, #fff3e8); }
  .diag-kind.con { color: var(--a2-text-dim, #d8cfc2); }
</style>
