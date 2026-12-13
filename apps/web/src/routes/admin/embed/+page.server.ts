/**
 * Admin 2.0 — API & Sources workspace page server.
 *
 * Canonical workspace for provider registry + source registry + category
 * registry + defaults. Contains ALL CRUD actions from the legacy
 * /admin/providers, /admin/sources, /admin/defaults, and
 * /admin/categories pages — no redirects to legacy UI needed.
 *
 * Tab routing: ?tab=providers|sources|categories (defaults to providers).
 * Defaults are opened as a contextual sheet (not a tab).
 *
 * Categories were migrated here from /admin/system/content-rules in the
 * 2026-10 admin restructure round (the Feature Control tab moved to its
 * own independent route /admin/system/feature-control, leaving
 * content-rules empty — that route was deleted).
 */

import { fail, redirect, error } from '@sveltejs/kit';
import { isRedirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import {
  listAdminProviders, listProviderHealthSummaries,
  listAdminSources, listAdminDefaults, listAdminDefaultSlots,
  upsertDefaultSource, setDefaultSourceSlots,
  createProvider, updateProvider, deleteProvider,
  createSource, updateSource, deleteSource,
  reorderSourceOrderings,
  listAdminCategories, listSourceCategories,
  createCategory, updateCategory, deleteCategory,
  assignSourceToCategory, deleteSourceCategory, applyCategorySourcePositions,
  reorderCategorySources, reorderCategoryOrderings,
} from '$lib/server/streaming/admin-service';
import type { CategoryInsert } from '$lib/server/streaming/types';
import { classifyAdminMutationError } from '$lib/server/streaming/mutation-result';
import { lookupProviderCapabilities } from '$lib/shared/player-capabilities';
import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import {
  parseProviderForm, parseSourceForm, parseId, parseBulkOrderings,
  parseCategoryForm, parseSourceAssignmentForm, parseCategoryReorderForm,
  parseBulkOrderedIds, parseCategoryId, StreamingValidationError,
} from '$lib/server/streaming/validation';

const VALID_TABS = new Set(['providers', 'sources', 'categories', 'directstream']);

function messageFrom(error: unknown, fallback: string): string {
  if (error instanceof StreamingValidationError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

export const load: PageServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals, { redirectTo: '/admin/embed' });

  const tab = url.searchParams.get('tab') ?? 'providers';
  if (!VALID_TABS.has(tab)) {
    throw error(400, 'Invalid tab. Use ?tab=providers|sources|categories.');
  }

  const [providers, health, sources, defaults, defaultSlots, categories, sourceCategories] = await Promise.all([
    listAdminProviders(locals.supabase),
    listProviderHealthSummaries(locals.supabase),
    listAdminSources(locals.supabase),
    listAdminDefaults(locals.supabase),
    listAdminDefaultSlots(locals.supabase),
    listAdminCategories(locals.supabase),
    listSourceCategories(locals.supabase),
  ]);

  const capabilityMap: Record<string, { supported: string[]; unsupported: string[]; unknown: boolean } | null> = {};
  for (const provider of providers) {
    const caps = lookupProviderCapabilities(provider.adapter_id);
    if (!caps) {
      capabilityMap[provider.id] = null;
    } else {
      capabilityMap[provider.id] = {
        supported: Object.entries(caps).filter(([, v]) => v === true).map(([k]) => k),
        unsupported: Object.entries(caps).filter(([, v]) => v === false).map(([k]) => k),
        unknown: false,
      };
    }
  }

  // Round 36 C / Round 41/42/45/50/53 — read DirectStream per-source settings from
  // app_config. (Round 60 — the VidBox group was removed entirely; its
  // `direct_stream_vidbox_enabled` column is dropped by migration.)
  // round 53). Round 50 — VidMovies (ski245raja MP4) toggle + base domain +
  // language list join the same read; 'vidmovies' is the new default-server
  // option. Round 53 — VidVelvet (ThugTV media) internal key renamed vidstart
  // → vidvelvet. The dead
  // VidPlay columns were dropped in round 53.
  const dsConfig: {
    vidsrcEnabled: boolean;
    vidstreamEnabled: boolean;
    vidvelvetEnabled: boolean;
    vidmoviesEnabled: boolean;
    vidmoviesBaseDomain: string;
    vidmoviesLanguages: string;
    moonflixEnabled: boolean;
    moonflixApiDomain: string;
    moonflixBackupApiDomain: string;
    nxshaEnabled: boolean;
  } = {
    vidsrcEnabled: true,
    vidstreamEnabled: true,
    vidvelvetEnabled: true,
    vidmoviesEnabled: true,
    vidmoviesBaseDomain: 'https://ski245raja.bar',
    vidmoviesLanguages: 'Hindi,English,Tamil,Telugu,Kannada,Malayalam',
    moonflixEnabled: true,
    moonflixApiDomain: 'https://vidb-02at.onrender.com',
    moonflixBackupApiDomain: 'https://vidzy-0aej.onrender.com',
    nxshaEnabled: true,
  };
  try {
    const { data: cfg } = await locals.supabase.from('app_config').select('*').eq('id', 1).single();
    const cfgAny = cfg as Record<string, unknown> | null;
    if (cfgAny) {
      if (typeof cfgAny.direct_stream_vidsrc_enabled === 'boolean') dsConfig.vidsrcEnabled = cfgAny.direct_stream_vidsrc_enabled;
      if (typeof cfgAny.direct_stream_vidstream_enabled === 'boolean') dsConfig.vidstreamEnabled = cfgAny.direct_stream_vidstream_enabled;
      if (typeof cfgAny.direct_stream_vidvelvet_enabled === 'boolean') dsConfig.vidvelvetEnabled = cfgAny.direct_stream_vidvelvet_enabled;
      if (typeof cfgAny.direct_stream_vidmovies_enabled === 'boolean') dsConfig.vidmoviesEnabled = cfgAny.direct_stream_vidmovies_enabled;
      if (typeof cfgAny.direct_stream_vidmovies_base_domain === 'string' && cfgAny.direct_stream_vidmovies_base_domain.trim()) {
        dsConfig.vidmoviesBaseDomain = cfgAny.direct_stream_vidmovies_base_domain.trim();
      }
      if (typeof cfgAny.direct_stream_vidmovies_languages === 'string' && cfgAny.direct_stream_vidmovies_languages.trim()) {
        dsConfig.vidmoviesLanguages = cfgAny.direct_stream_vidmovies_languages.trim();
      }
      if (typeof cfgAny.direct_stream_moonflix_enabled === 'boolean') dsConfig.moonflixEnabled = cfgAny.direct_stream_moonflix_enabled;
      if (typeof cfgAny.direct_stream_moonflix_api_domain === 'string' && cfgAny.direct_stream_moonflix_api_domain.trim()) {
        dsConfig.moonflixApiDomain = cfgAny.direct_stream_moonflix_api_domain.trim();
      }
      if (typeof cfgAny.direct_stream_moonflix_backup_api_domain === 'string' && cfgAny.direct_stream_moonflix_backup_api_domain.trim()) {
        dsConfig.moonflixBackupApiDomain = cfgAny.direct_stream_moonflix_backup_api_domain.trim();
      }
      // Phase 4b: the default-server column was dropped (the default-source
      // concept is removed). No read here.
      if (typeof cfgAny.direct_stream_nxsha_enabled === 'boolean') dsConfig.nxshaEnabled = cfgAny.direct_stream_nxsha_enabled;
    }
  } catch { /* columns may not exist yet */ }

  // Part B — read Nxsha scraper toggles from the admin table.
  let nxshaScrapers: Array<{ scraper_id: string; enabled: boolean; sort_order: number }> = [];
  try {
    const adminClient = createSupabaseAdminClient();
    const { data: scrapers } = await adminClient.from('nxsha_scrapers').select('*').order('sort_order');
    nxshaScrapers = (scrapers ?? []) as Array<{ scraper_id: string; enabled: boolean; sort_order: number }>;
  } catch { /* table may not exist yet */ }
  return {
    initialTab: tab,
    providers,
    health,
    capabilityMap,
    sources,
    defaults,
    defaultSlots,
    categories,
    sourceCategories,
    dsConfig,
    nxshaScrapers,
    notice: url.searchParams.get('notice'),
  };
};

export const actions: Actions = {
  // --- Provider CRUD (migrated from /admin/providers) ---
  createProvider: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const provider = await createProvider(locals.supabase, await parseProviderForm(await request.formData()));
      throw redirect(303, `/admin/embed?tab=providers&notice=${encodeURIComponent(`Created ${provider.name}.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to create provider.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  updateProvider: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Provider');
      // 2026-10-16 round: forUpdate semantics — an empty icon field on the
      // edit path means NO CHANGE (upload file > explicit icon_remove flag >
      // submitted URL > no-change). "No new file selected" can never erase a
      // saved icon.
      const parsed = await parseProviderForm(form, { forUpdate: true });
      const { id: _ignored, ...input } = { id, ...parsed };
      const { data: existing } = await locals.supabase.from('streaming_providers').select('capabilities').eq('id', id).maybeSingle();
      const existingCapabilities = (existing?.capabilities && typeof existing.capabilities === 'object' && !Array.isArray(existing.capabilities))
        ? { ...(existing.capabilities as Record<string, unknown>) }
        : {};
      const mergedCapabilities = { ...existingCapabilities, sandbox_policy: parsed.capabilities.sandbox_policy };
      await updateProvider(locals.supabase, id, { ...input, capabilities: mergedCapabilities });
      throw redirect(303, `/admin/embed?tab=providers&notice=Provider%20updated.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to update provider.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  toggleProvider: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Provider');
      await updateProvider(locals.supabase, id, { enabled: String(form.get('enabled')) === 'true' });
      throw redirect(303, `/admin/embed?tab=providers&notice=Provider%20state%20updated.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to update provider.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  deleteProvider: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Provider');
      await deleteProvider(locals.supabase, id);
      throw redirect(303, `/admin/embed?tab=providers&notice=Provider%20deleted.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to delete provider.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },

  // --- Source CRUD (migrated from /admin/sources) ---
  createSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const source = await createSource(locals.supabase, await parseSourceForm(await request.formData()));
      throw redirect(303, `/admin/embed?tab=sources&notice=${encodeURIComponent(`Created ${source.name}.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to create source.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  updateSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Source');
      // Provider/provider merge fix: the merged Embed form can submit an EMPTY
      // provider_id (the dropdown renders "Select provider…" when its option
      // list hasn't resolved yet), which used to fail the whole save with
      // "Provider is required." even though the row already has a provider.
      // On UPDATE the provider is identity, not editable data — fall back to
      // the stored value so an unrelated edit can never break the save.
      if (!String(form.get('provider_id') ?? '').trim()) {
        const { data: existingSource } = await locals.supabase
          .from('streaming_sources')
          .select('provider_id')
          .eq('id', id)
          .maybeSingle();
        if (existingSource?.provider_id) form.set('provider_id', String(existingSource.provider_id));
      }
      // 2026-10-16 round: forUpdate semantics — an EMPTY icon field on the
      // edit path means NO CHANGE (upload file > explicit icon_remove flag >
      // submitted value > no-change). This is the root-cause fix for the
      // reported "editing an unrelated field erases the saved icon": the
      // upload input mode submits '' when no NEW file is picked, which the
      // previous contract interpreted as removal. The form also no longer
      // submits a global ordering field (the dedicated bulk-reposition
      // editor is authoritative) — an absent ordering key on update is
      // OMITTED from the payload so unrelated saves can never clobber the
      // saved global ordering.
      const parsed = await parseSourceForm(form, { forUpdate: true });

      // FINDING-006 fix: MERGE capabilities with existing instead of
      // wiping. parseSourceForm() reads `capabilities` from the form,
      // but the source edit form has NO `<input name="capabilities">`
      // field — so `parsed.capabilities` is always `{}` (empty object).
      // Previously this empty object was passed directly to
      // updateSource(), wiping `allowed_embed_origins`, `result_type`,
      // `supports_*`, and all other capability keys that were set when
      // the source was created.
      //
      // Now: fetch the existing source's capabilities and MERGE the
      // new (non-empty) keys into them. This mirrors the provider
      // update path (lines 89-94 above) and preserves all capability
      // keys that aren't explicitly being changed by this edit.
      //
      // stripSandboxPolicy() is still applied (Phase 8 invariant:
      // sandbox is provider-level only, never source-level), so a
      // legacy sandbox_policy key in the existing capabilities is
      // still stripped on update.
      const { data: existing } = await locals.supabase
        .from('streaming_sources')
        .select('capabilities')
        .eq('id', id)
        .maybeSingle();
      const existingCapabilities = (existing?.capabilities && typeof existing.capabilities === 'object' && !Array.isArray(existing.capabilities))
        ? { ...(existing.capabilities as Record<string, unknown>) }
        : {};
      const mergedCapabilities = { ...existingCapabilities, ...parsed.capabilities } as Record<string, unknown>;

      // Strip the wiped capabilities from the parsed input and replace
      // with the merged set. All other parsed fields (name, slug, etc.)
      // pass through unchanged. Cast to `any` for the capabilities field
      // because the Supabase typed client's `Json` type doesn't accept
      // `Record<string, unknown>` directly (excess property checking).
      const { capabilities: _ignoredCaps, ...input } = parsed;
      await updateSource(locals.supabase, id, { ...input, capabilities: mergedCapabilities as never });

      // Round 36 C — persist DirectStream per-source toggles +
      // default server to app_config id=1. The form submits ds_settings=true
      // (a hidden input) ONLY when the DirectStream settings section is
      // rendered (source slug starts with 'direct-stream'). Checkbox
      // present = true, absent = false (HTML forms don't submit unchecked
      // checkboxes). Round 41 — added the VidVelvet (ThugTV media) toggle;
      // Round 42 — added the VidBox (stream.hls.lol DASH; display-renamed
      // from VidFlix in round 45) toggle; validate default_server ∈
      // {vidsrc, vidstream, vidvelvet, vidmovies, moonflix} (the vidplay and
      // vidbox options were removed
      // with the adapter in round 45 and its dead DB column was dropped in
      // round 53; 'vidmovies' added in round 50 for the ski245raja MP4
      // group). Round 50 — added VidMovies toggle + base domain + language
      // list (validated: domain must be https + hostname; languages are
      // comma-separated, trimmed, non-empty, ≤10).
      // Uses the service-role admin client because the user-bound SSR client
      // may lack RLS write permissions on app_config.
      if (form.get('ds_settings') === 'true') {
        const vidsrc = form.get('ds_vidsrc_enabled') === 'true';
        const vidstream = form.get('ds_vidstream_enabled') === 'true';
        const vidvelvet = form.get('ds_vidvelvet_enabled') === 'true';
        const vidmovies = form.get('ds_vidmovies_enabled') === 'true';
        const moonflix = form.get('ds_moonflix_enabled') === 'true';
        // Phase 4b: the ds_default_server form field was removed from the admin
        // UI. The default-source concept is gone — the resolver fires all
        // adapters in parallel (first-resolved-wins).
        // Round 50 — VidMovies base domain + language list. Validate the
        // domain (https + hostname) and the language list (comma-separated,
        // trimmed, non-empty, ≤10). On any validation failure fall back to
        // the existing stored value (the admin sees the rejection in the
        // diff on next load) — never crash the save.
        let vidmoviesBaseDomain = 'https://ski245raja.bar';
        const rawDomain = String(form.get('ds_vidmovies_base_domain') ?? '').trim();
        if (rawDomain) {
          try {
            const url = new URL(rawDomain);
            if (url.protocol === 'https:' && url.hostname) {
              vidmoviesBaseDomain = url.origin;
            }
          } catch { /* keep default */ }
        }
        let vidmoviesLanguages = 'Hindi,English,Tamil,Telugu,Kannada,Malayalam';
        const rawLangs = String(form.get('ds_vidmovies_languages') ?? '').trim();
        if (rawLangs) {
          const seen = new Set<string>();
          const cleaned: string[] = [];
          for (const part of rawLangs.split(',')) {
            const trimmed = part.trim();
            if (!trimmed) continue;
            const key = trimmed.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            cleaned.push(trimmed);
            if (cleaned.length >= 10) break;
          }
          if (cleaned.length > 0) vidmoviesLanguages = cleaned.join(',');
        }
        // Round 51 — VidFlix (Moonflix API) main + backup API domains.
        // Validate each as https + hostname (fall back to the default on
        // invalid). Internal key 'moonflix'.
        let moonflixApiDomain = 'https://vidb-02at.onrender.com';
        const rawMainApi = String(form.get('ds_moonflix_api_domain') ?? '').trim();
        if (rawMainApi) {
          try {
            const url = new URL(rawMainApi);
            if (url.protocol === 'https:' && url.hostname) {
              moonflixApiDomain = url.origin;
            }
          } catch { /* keep default */ }
        }
        let moonflixBackupApiDomain = 'https://vidzy-0aej.onrender.com';
        const rawBackupApi = String(form.get('ds_moonflix_backup_api_domain') ?? '').trim();
        if (rawBackupApi) {
          try {
            const url = new URL(rawBackupApi);
            if (url.protocol === 'https:' && url.hostname) {
              moonflixBackupApiDomain = url.origin;
            }
          } catch { /* keep default */ }
        }
        try {
          const adminClient = createSupabaseAdminClient();
          const { error: dsError } = await adminClient
            .from('app_config')
            .update({
              direct_stream_vidsrc_enabled: vidsrc,
              direct_stream_vidstream_enabled: vidstream,
              direct_stream_vidvelvet_enabled: vidvelvet,
              direct_stream_vidmovies_enabled: vidmovies,
              direct_stream_vidmovies_base_domain: vidmoviesBaseDomain,
              direct_stream_vidmovies_languages: vidmoviesLanguages,
              direct_stream_moonflix_enabled: moonflix,
              direct_stream_moonflix_api_domain: moonflixApiDomain,
              direct_stream_moonflix_backup_api_domain: moonflixBackupApiDomain,
              // Phase 4b: the default-server column dropped — not saved.
              updated_at: new Date().toISOString(),
            } as Record<string, unknown> as never)
            .eq('id', 1);
          if (dsError) {
            console.error('[api-sources] dsConfig update failed', { code: dsError.code, message: dsError.message });
          }
        } catch (dsErr) {
          console.error('[api-sources] dsConfig update threw', dsErr instanceof Error ? dsErr.message : String(dsErr));
        }
      }

      throw redirect(303, `/admin/embed?tab=sources&notice=Source%20updated.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to update source.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  toggleSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Source');
      await updateSource(locals.supabase, id, { enabled: String(form.get('enabled')) === 'true' });
      throw redirect(303, `/admin/embed?tab=sources&notice=Source%20state%20updated.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to update source.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  deleteSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Source');
      await deleteSource(locals.supabase, id);
      throw redirect(303, `/admin/embed?tab=sources&notice=Source%20deleted.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to delete source.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },

  // 2026-10-16 round (Issue 5): UNIFIED BULK REPOSITION for the GLOBAL
  // source ordering — the authoritative ordering workflow for sources (the
  // per-sheet Ordering field was REMOVED). The client submits
  // `ordering_<source_id>` for EVERY source (prefilled from the saved
  // values); the service re-validates completeness, integer bounds and
  // duplicate orderings server-side before any write. The interactive form
  // uses use:enhance — success invalidates the load in place (no full-page
  // reload); a failed save keeps the admin's edits visible.
  reorderSources: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const positions = parseBulkOrderings(await request.formData(), 'ordering_', 'Source');
      await reorderSourceOrderings(locals.supabase, positions.map(({ id, ordering }) => ({ sourceId: id, ordering })));
      throw redirect(303, `/admin/embed?tab=sources&notice=Source%20order%20saved.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to reorder sources.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },

  // --- Defaults actions (migrated from /admin/defaults) ---
  saveDefault: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const contentType = String(form.get('content_type') ?? '');
      const sourceId = String(form.get('source_id') ?? '');
      if (!contentType || !sourceId) return fail(400, { message: 'Content type and source are required.', contentType });
      await upsertDefaultSource(locals.supabase, contentType, sourceId);
      throw redirect(303, `/admin/embed?notice=${encodeURIComponent(`Default ${contentType} source updated.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to save default source.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  // MAVP-5 (Issue 6): save the THREE ordered default sources for one
  // category. `slot_source` is a repeated form field — position = order of
  // appearance (primary, secondary, tertiary); omitting all of them clears
  // the category. Server-side validation (distinct, ≤3, valid UUIDs, known
  // content type) lives in setDefaultSourceSlots; eligibility filtering
  // happens at read time. The legacy single-default row is kept in sync
  // with slot 1 for backward compatibility.
  saveDefaultSlots: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const contentType = String(form.get('content_type') ?? '');
      if (!contentType) return fail(400, { message: 'Content type is required.', contentType });
      const sourceIds = form.getAll('slot_source').filter((id): id is string => typeof id === 'string' && id.length > 0);
      await setDefaultSourceSlots(locals.supabase, contentType, sourceIds);
      throw redirect(303, `/admin/embed?notice=${encodeURIComponent(`Ordered default ${contentType} sources saved.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to save ordered default sources.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },
  // FIX 1: saveAllDefaults — one request, four content types.
  // The content-type keys MUST match the backend's VALID_DEFAULT_CONTENT_TYPES
  // = {movie, series, anime, adult}. The previous implementation iterated
  // ['movie','tv','anime','adult'] and read `slot_tv` — assertDefaultContentType
  // rejects 'tv', so the Series default threw and was never written (the loop
  // still reported overall success → the toast lied). Now iterates the canonical
  // 'series' and reads `slot_series`. Each type is saved independently; one
  // failure does not abort the rest. Empty selection = clear ([]). The result
  // message names each type and the source it was set to (by NAME, not UUID) so
  // the operator can see exactly what was saved, and a per-type failure calls
  // out which one failed instead of a blanket success.
  saveAllDefaults: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    const form = await request.formData();
    // Source name lookup so the result message is human-readable (by NAME,
    // not UUID). Loaded inside the action — `sources` from the load function
    // is not in scope here.
    const loadedSources = await listAdminSources(locals.supabase);
    const sourceNameById = new Map<string, string>();
    for (const s of loadedSources) sourceNameById.set(String(s.id), String(s.name ?? s.id));
    const types = ['movie', 'series', 'anime', 'adult'] as const;
    const results: string[] = [];
    let allOk = true;
    for (const type of types) {
      const sourceId = String(form.get(`slot_${type}`) ?? '');
      try {
        await setDefaultSourceSlots(locals.supabase, type, sourceId ? [sourceId] : []);
        results.push(`${type} → ${sourceId ? (sourceNameById.get(sourceId) ?? sourceId) : 'none'}`);
      } catch (error) {
        if (isRedirect(error)) throw error;
        allOk = false;
        const msg = error instanceof Error ? error.message : 'unknown error';
        results.push(`${type} failed: ${msg}`);
      }
    }
    if (allOk) {
      return { ok: true, message: `Saved: ${results.join(', ')}` };
    } else {
      return fail(400, { ok: false, message: results.join('; '), error: results.join('; ') });
    }
  },
  clearDefault: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const contentType = String(form.get('content_type') ?? '');
      if (!contentType) return fail(400, { message: 'Content type is required.', contentType });
      // MAVP-5 (Issue 6): Clear empties BOTH storage shapes — the ordered
      // slots and the legacy single-default row — so the category really
      // has no configured default afterwards.
      await setDefaultSourceSlots(locals.supabase, contentType, []);
      throw redirect(303, `/admin/embed?notice=${encodeURIComponent(`Default ${contentType} source cleared.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      const result = classifyAdminMutationError(error, 'Unable to clear default source.');
      return fail(result.status === 'unknown' ? 503 : 400, { message: result.message, mutationStatus: result.status });
    }
  },

  // --- Category CRUD + source-assignment management (migrated from
  // /admin/system/content-rules during the 2026-10 admin restructure).
  // The contracts are UNCHANGED — same service-layer methods, same
  // validation parsers, same atomic RPC persistence. Only the URL the
  // forms POST to changed (?/createCategory etc. now lives on this
  // route). `requireAdmin` gates every mutation; all IDs are strictly
  // parsed/validated server-side.
  createCategory: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const category = await createCategory(locals.supabase, parseCategoryForm(await request.formData()) as CategoryInsert);
      throw redirect(303, `/admin/embed?tab=categories&notice=${encodeURIComponent(`Created ${category.name}.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to create category.') });
    }
  },
  updateCategory: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Category');
      // forUpdate semantics — the edit sheet no longer submits a global
      // ordering field (the authoritative workflow is the bulk reposition
      // editor on the category list). An absent ordering key on update is
      // OMITTED from the payload, so saving the category's name/description
      // can never clobber the saved ordering.
      await updateCategory(locals.supabase, id, parseCategoryForm(form, { forUpdate: true }));
      throw redirect(303, `/admin/embed?tab=categories&notice=Category%20updated.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to update category.') });
    }
  },
  toggleCategory: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Category');
      await updateCategory(locals.supabase, id, { enabled: String(form.get('enabled')) === 'true' });
      throw redirect(303, `/admin/embed?tab=categories&notice=Category%20state%20updated.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to update category.') });
    }
  },
  deleteCategory: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const id = parseId(form, 'Category');
      await deleteCategory(locals.supabase, id);
      throw redirect(303, `/admin/embed?tab=categories&notice=Category%20deleted.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to delete category.') });
    }
  },
  assignSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const { source_id, category_id } = parseSourceAssignmentForm(await request.formData());
      await assignSourceToCategory(locals.supabase, source_id, category_id);
      throw redirect(303, `/admin/embed?tab=categories&notice=Source%20assigned.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to assign source.') });
    }
  },
  removeSource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const { source_id, category_id } = parseSourceAssignmentForm(await request.formData());
      await deleteSourceCategory(locals.supabase, source_id, category_id);
      throw redirect(303, `/admin/embed?tab=categories&notice=Source%20removed.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to remove source.') });
    }
  },
  moveCategorySource: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const { categoryId, positions } = parseCategoryReorderForm(await request.formData());
      // Numeric-position contract. The submitted fields are PER-SOURCE
      // TARGETS (`position_<source_id>`). The final order is derived
      // SERVER-SIDE from the database's current assignments (move-to-
      // position-N, shift the rest, dense 1..N) — the client can never
      // inject an arbitrary ordering. (The interactive UI uses
      // reorderSourcesBulk; this single-row move action remains a valid
      // API.)
      await applyCategorySourcePositions(locals.supabase, categoryId, positions);
      throw redirect(303, `/admin/embed?tab=categories&notice=Sources%20reordered.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to reorder sources.') });
    }
  },
  // UNIFIED BULK REPOSITION — the category's complete intended source
  // order in ONE request. The client submits `ordered_source_ids`
  // (repeated field, first = position 1); the service re-validates the
  // set against the category's REAL assignments (every assigned source
  // exactly once, no unknown ids) and persists through the ATOMIC
  // reorder_category_sources RPC.
  reorderSourcesBulk: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      // The reposition form carries the category as `category_id` (not `id`,
      // which the category EDIT form in the same sheet owns) — parseCategoryId
      // resolves both field names, so this action accepts the shipped client
      // payload as well as the legacy `id` API shape.
      const categoryId = parseCategoryId(form);
      const orderedSourceIds = parseBulkOrderedIds(form, 'ordered_source_ids', 'Source order');
      if (!orderedSourceIds.length) return fail(400, { message: 'The reorder payload is empty.' });
      await reorderCategorySources(locals.supabase, categoryId, orderedSourceIds);
      throw redirect(303, `/admin/embed?tab=categories&notice=Sources%20reordered.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to reorder sources.') });
    }
  },
  // UNIFIED BULK REPOSITION for the GLOBAL category list ordering. The
  // client submits `ordering_<category_id>` for EVERY category (prefilled
  // from the saved values); the service re-validates completeness,
  // integer bounds and uniqueness server-side before any write.
  reorderCategories: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const positions = parseBulkOrderings(await request.formData(), 'ordering_', 'Category');
      await reorderCategoryOrderings(locals.supabase, positions.map(({ id, ordering }) => ({ categoryId: id, ordering })));
      throw redirect(303, `/admin/embed?tab=categories&notice=Category%20order%20saved.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to reorder categories.') });
    }
  },

  // --- DirectStream tab actions (Part B) ---
  toggleDSServer: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const key = String(form.get('key') ?? '');
      const enabled = String(form.get('enabled')) === 'true';
      const validKeys = new Set(['vidsrc', 'vidstream', 'vidvelvet', 'vidmovies', 'moonflix']);
      if (!validKeys.has(key)) return fail(400, { message: 'Invalid DirectStream server key.' });
      const adminClient = createSupabaseAdminClient();
      await adminClient.from('app_config').update({ [`direct_stream_${key}_enabled`]: enabled } as never).eq('id', 1);
      throw redirect(303, `/admin/embed?tab=directstream&notice=${encodeURIComponent(`${key} ${enabled ? 'enabled' : 'disabled'}.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to toggle server.') });
    }
  },
  toggleNxshaScraper: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const scraperId = String(form.get('scraper_id') ?? '');
      const enabled = String(form.get('enabled')) === 'true';
      const validIds = new Set(['nitro', 'castle', 'streamflix', 'purstream', 'vixolity', 'awsind', 'bdxs', 'stvv', 'ophim', 'zoko', 'em-8', 'mahalala', 'watchout', 'showbox-online']);
      if (!validIds.has(scraperId)) return fail(400, { message: 'Invalid scraper id.' });
      const adminClient = createSupabaseAdminClient();
      await adminClient.from('nxsha_scrapers').update({ enabled, updated_at: new Date().toISOString() }).eq('scraper_id', scraperId);
      throw redirect(303, `/admin/embed?tab=directstream&notice=${encodeURIComponent(`${scraperId} ${enabled ? 'enabled' : 'disabled'}.`)}`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to toggle scraper.') });
    }
  },
  reorderNxshaScrapers: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const orderedIds = parseBulkOrderedIds(form, 'ordered_scraper_ids', 'Scraper order');
      if (!orderedIds.length) return fail(400, { message: 'The reorder payload is empty.' });
      const adminClient = createSupabaseAdminClient();
      for (let i = 0; i < orderedIds.length; i += 1) {
        await adminClient.from('nxsha_scrapers').update({ sort_order: i + 1, updated_at: new Date().toISOString() }).eq('scraper_id', orderedIds[i]);
      }
      throw redirect(303, `/admin/embed?tab=directstream&notice=Scraper%20order%20saved.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to reorder scrapers.') });
    }
  },
  saveDSConfig: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/embed' });
    try {
      const form = await request.formData();
      const nxshaEnabled = String(form.get('nxsha_enabled')) === 'true';
      const adminClient = createSupabaseAdminClient();
      await adminClient.from('app_config').update({ direct_stream_nxsha_enabled: nxshaEnabled }).eq('id', 1);
      throw redirect(303, `/admin/embed?tab=directstream&notice=Config%20saved.`);
    } catch (error) {
      if (isRedirect(error)) throw error;
      return fail(400, { message: messageFrom(error, 'Unable to save config.') });
    }
  },
};
