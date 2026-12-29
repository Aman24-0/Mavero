<script lang="ts">
  /**
   * EmbedEditSheet — redesign v2.
   * Sectioned edit sheet: Identity → Presentation → Availability.
   * Sticky footer (Cancel / Save changes).
   * Uses MavDropdown instead of native <select>.
   */
  import MavDropdown from '$lib/components/admin2/MavDropdown.svelte';
  import { X } from 'lucide-svelte';

  let {
    open = false,
    source = null as Record<string, unknown> | null,
    providers = [] as Record<string, unknown>[],
    onClose,
  }: {
    open?: boolean;
    source?: Record<string, unknown> | null;
    providers?: Record<string, unknown>[];
    onClose: () => void;
  } = $props();

  // Form state
  let name = $state('');
  let slug = $state('');
  let providerId = $state('');
  let integrationType = $state('template');
  let status = $state('active');
  let visibility = $state('public');
  let identifierMode = $state('tmdb_id');
  let iconUrl = $state('');
  let movieTemplate = $state('');
  let seriesTemplate = $state('');

  $effect(() => {
    if (source) {
      // The parent (admin/embed/+page.svelte) passes a MAPPED row with
      // camelCase keys (providerId / integrationType / movieTemplate /
      // seriesTemplate / identifierMode). Reading the raw snake_case columns
      // here left every field undefined, so the edit sheet showed
      // "Select provider…" and EMPTY templates — and saving could wipe them.
      // Read the mapped keys first, keeping snake_case as a fallback for any
      // caller that still passes the raw DB row.
      const pick = (camel: string, snake: string): string => {
        const value = source[camel] ?? source[snake];
        return value === undefined || value === null ? '' : String(value);
      };
      name = pick('name', 'name');
      slug = pick('slug', 'slug');
      providerId = pick('providerId', 'provider_id');
      integrationType = pick('integrationType', 'integration_type') || 'template';
      status = pick('status', 'status') || 'active';
      visibility = pick('visibility', 'visibility') || 'public';
      identifierMode = pick('identifierMode', 'identifier_mode') || 'tmdb_id';
      iconUrl = pick('icon', 'icon');
      movieTemplate = pick('movieTemplate', 'movie_template');
      seriesTemplate = pick('seriesTemplate', 'series_template');
    } else {
      name = ''; slug = ''; providerId = ''; integrationType = 'template';
      status = 'active'; visibility = 'public'; identifierMode = 'tmdb_id';
      iconUrl = ''; movieTemplate = ''; seriesTemplate = '';
    }
  });

  const providerOptions = $derived(providers.map((p: Record<string, unknown>) => ({
    value: String(p.id),
    label: String(p.name ?? ''),
  })));

  const integrationOptions = [
    { value: 'template', label: 'Template' },
    { value: 'embed', label: 'Embed' },
    { value: 'custom', label: 'Custom' },
    { value: 'api', label: 'API' },
  ];

  const statusOptions = [
    { value: 'active', label: 'Active' },
    { value: 'experimental', label: 'Experimental' },
    { value: 'maintenance', label: 'Maintenance' },
  ];

  const visibilityOptions = [
    { value: 'public', label: 'Public' },
    { value: 'private', label: 'Private' },
  ];

  const identifierOptions = [
    { value: 'tmdb_id', label: 'TMDB ID' },
    { value: 'imdb_id', label: 'IMDb ID' },
  ];

  function handleSubmit(e: SubmitEvent) {
    // Let the form submit naturally to the server action
    // The form's action attribute determines which action is called
  }
</script>

{#if open}
  <div class="mav-sheet-wrap on" onclick={onClose}>
    <div class="mav-sheet-bg"></div>
    <form
      class="mav-sheet"
      method="POST"
      action={source ? '?/updateSource' : '?/createSource'}
      onclick={(e) => e.stopPropagation()}
    >
      <div class="mav-sheet-h">
        <h3>{source ? 'Edit' : 'Add'} embed source</h3>
        <button type="button" class="mav-icon-btn" onclick={onClose}><X size={15} /></button>
      </div>
      <div class="mav-sheet-b">
        {#if source}<input type="hidden" name="id" value={source.id} />{/if}

        <!-- Identity -->
        <div class="mav-section-label">Identity</div>
        <div class="mav-field">
          <label>Display name</label>
          <input class="mav-input" name="name" value={name} required />
        </div>
        <div class="mav-field">
          <label>Slug {source ? '(immutable)' : ''}</label>
          <!-- 2026-12-29 — a DISABLED input is never submitted, so editing an
               existing source posted an empty slug and the server rejected it
               with "Source slug is required.". READONLY keeps the value in
               the payload while still preventing edits. -->
          <input class="mav-input" name="slug" value={slug} readonly={!!source} style="opacity: {source ? '0.55' : '1'}" required />
        </div>
        <div class="mav-field">
          <label>Provider</label>
          <MavDropdown value={providerId} options={providerOptions} placeholder="Select provider…" onchange={(v) => providerId = v} />
          <input type="hidden" name="provider_id" value={providerId} />
        </div>
        <div class="mav-field">
          <label>Integration type</label>
          <MavDropdown value={integrationType} options={integrationOptions} onchange={(v) => integrationType = v} />
          <input type="hidden" name="integration_type" value={integrationType} />
        </div>

        <!-- Presentation -->
        <div class="mav-section-label">Presentation</div>
        <div class="mav-field">
          <label>Icon URL</label>
          <input class="mav-input" name="icon" value={iconUrl} placeholder="https://…" />
        </div>
        <div class="mav-field">
          <label>Movie template</label>
          <input class="mav-input" name="movie_template" value={movieTemplate} placeholder={'https://example.com/embed/movie/{tmdb_id}'} />
        </div>
        <div class="mav-field">
          <label>Series template</label>
          <input class="mav-input" name="series_template" value={seriesTemplate} placeholder={'https://example.com/embed/tv/{tmdb_id}?s={season}&e={episode}'} />
        </div>

        <!-- Availability -->
        <div class="mav-section-label">Availability</div>
        <div class="mav-field">
          <label>Status</label>
          <MavDropdown value={status} options={statusOptions} onchange={(v) => status = v} />
          <input type="hidden" name="status" value={status} />
        </div>
        <div class="mav-field">
          <label>Visibility</label>
          <MavDropdown value={visibility} options={visibilityOptions} onchange={(v) => visibility = v} />
          <input type="hidden" name="visibility" value={visibility} />
        </div>
        <div class="mav-field">
          <label>Identifier mode</label>
          <MavDropdown value={identifierMode} options={identifierOptions} onchange={(v) => identifierMode = v} />
          <input type="hidden" name="identifier_mode" value={identifierMode} />
        </div>
      </div>
      <div class="mav-sheet-f">
        <button type="button" class="mav-pill" onclick={onClose}>Cancel</button>
        <button type="submit" class="mav-pill primary">Save changes</button>
      </div>
    </form>
  </div>
{/if}

<style>
  .mav-sheet-wrap { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 16px; }
  .mav-sheet-bg { position: absolute; inset: 0; background: rgba(6, 4, 3, 0.74); backdrop-filter: blur(3px); }
  .mav-sheet { position: relative; width: min(540px, 100%); max-height: 86vh; background: var(--a2-glass); border: 1px solid var(--a2-border-strong); border-radius: 20px; backdrop-filter: blur(26px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 40px 90px -40px rgba(0, 0, 0, 0.95); }
  .mav-sheet-h { display: flex; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--a2-border); }
  .mav-sheet-h h3 { font-size: 15px; font-weight: 600; flex: 1; margin: 0; color: var(--a2-text); }
  .mav-sheet-b { overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; overscroll-behavior: contain; }
  .mav-sheet-f { padding: 14px 18px; border-top: 1px solid var(--a2-border); display: flex; gap: 9px; justify-content: flex-end; padding-bottom: calc(14px + env(safe-area-inset-bottom)); }
  .mav-section-label { font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--a2-amber); padding-bottom: 2px; }
  .mav-field label { display: block; font-family: var(--a2-font-mono); font-size: 9.5px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--a2-text-dim); margin-bottom: 7px; }
  .mav-input { width: 100%; height: 42px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); color: var(--a2-text); padding: 0 13px; font: inherit; font-size: 13.5px; outline: none; transition: border-color 0.15s; }
  .mav-input:focus { border-color: var(--a2-amber); box-shadow: 0 0 0 3px var(--a2-amber-soft); }
  .mav-pill { display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px; border-radius: 11px; background: var(--a2-surface-1); border: 1px solid var(--a2-border-strong); font-size: 12.5px; font-weight: 500; color: var(--a2-text); cursor: pointer; }
  .mav-pill.primary { background: var(--a2-amber); border-color: var(--a2-amber); color: var(--a2-amber-ink); font-weight: 600; }
  .mav-icon-btn { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--a2-surface-2); border: 1px solid var(--a2-border); color: var(--a2-text-muted); cursor: pointer; }
</style>
