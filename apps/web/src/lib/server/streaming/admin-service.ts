import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '$lib/server/supabase/database.types';
import { invalidatePublicStreamingConfig } from './public-config';
import type { ProviderInsert, ProviderUpdate, SourceInsert, SourceUpdate, StreamingDefaultInsert, StreamingDefaultRow, StreamingDefaultSlotRow, StreamingProviderRow, StreamingSourceRow, AdminOverview, ProviderHealthSummary } from './types';
import { applyPositionEdits } from '$lib/shared/reorder';
import { listProviderHealthSummaries as loadProviderHealthSummaries } from './health-service';
import { isMissingDefaultSlotsTableError } from './public-config';

type StreamingClient = SupabaseClient<Database>;

type RegistryError = { code?: string; message?: string } | null;

function throwRegistryError(operation: string, registryError: RegistryError): never {
  if (registryError?.code === '23505') throw new Error('A record with this slug or ordering already exists.');
  if (registryError?.code === '23503') throw new Error('This record references a missing or dependent registry record.');
  if (registryError?.code === '23514') throw new Error('The configuration failed a database safety check.');
  if (registryError?.code === '42501') throw new Error('You are not authorized to change the streaming registry.');
  throw new Error(`${operation} failed. Please try again.`);
}

/**
 * Task 13: detects "RPC not deployed yet" (Supabase returns 42883 or
 * PGRST202 when the migration behind an RPC has not been applied). Mirrors
 * the set_addon_link_types fallback precedent in stremio/admin-addons.ts.
 */
function isMissingRpc(name: string, error: RegistryError): boolean {
  const code = error?.code ?? '';
  const message = error?.message ?? '';
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    new RegExp(name, 'i').test(message) ||
    /does not exist/i.test(message)
  );
}

async function count(client: StreamingClient, table: 'streaming_providers' | 'streaming_sources', filters: Record<string, string> = {}) {
  let query = client.from(table).select('id', { count: 'exact', head: true });
  for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
  const { count: total, error } = await query;
  if (error) throwRegistryError(`Count ${table}`, error);
  return total ?? 0;
}

export async function getAdminOverview(client: StreamingClient): Promise<AdminOverview> {
  const [providerCount, activeProviderCount, sourceCount, activeSourceCount, maintenanceCount, experimentalCount, metaResult] = await Promise.all([
    count(client, 'streaming_providers'),
    count(client, 'streaming_providers', { enabled: 'true' }),
    count(client, 'streaming_sources'),
    count(client, 'streaming_sources', { enabled: 'true' }),
    client.from('streaming_providers').select('id', { count: 'exact', head: true }).eq('status', 'maintenance'),
    client.from('streaming_providers').select('id', { count: 'exact', head: true }).eq('status', 'experimental'),
    client.from('streaming_config_meta').select('version,updated_at').eq('id', 1).limit(1).maybeSingle(),
  ]);
  if (maintenanceCount.error) throwRegistryError('Read maintenance count', maintenanceCount.error);
  if (experimentalCount.error) throwRegistryError('Read experimental count', experimentalCount.error);
  if (metaResult.error) throwRegistryError('Read config version', metaResult.error);
  return {
    providerCount,
    activeProviderCount,
    sourceCount,
    activeSourceCount,
    maintenanceCount: maintenanceCount.count ?? 0,
    experimentalCount: experimentalCount.count ?? 0,
    configVersion: metaResult.data?.version ?? 1,
    configUpdatedAt: metaResult.data?.updated_at ?? new Date(0).toISOString(),
  };
}

export async function listAdminProviders(client: StreamingClient): Promise<StreamingProviderRow[]> {
  const { data, error } = await client.from('streaming_providers').select('*').order('name');
  if (error) throwRegistryError('List providers', error);
  return data ?? [];
}

export async function listProviderHealthSummaries(client: StreamingClient): Promise<Record<string, ProviderHealthSummary>> {
  return loadProviderHealthSummaries(client);
}

export async function listAdminSources(client: StreamingClient): Promise<StreamingSourceRow[]> {
  const { data, error } = await client.from('streaming_sources').select('*').order('ordering').order('name');
  if (error) throwRegistryError('List sources', error);
  return data ?? [];
}

export async function createProvider(client: StreamingClient, input: ProviderInsert) {
  const { data, error } = await client.from('streaming_providers').insert(input).select('*').single();
  if (error) throwRegistryError('Create provider', error);
  invalidatePublicStreamingConfig();
  return data;
}

export async function updateProvider(client: StreamingClient, id: string, input: ProviderUpdate) {
  const { data, error } = await client.from('streaming_providers').update(input).eq('id', id).select('*').single();
  if (error) throwRegistryError('Update provider', error);
  invalidatePublicStreamingConfig();
  return data;
}

export async function deleteProvider(client: StreamingClient, id: string) {
  const dependentSources = await count(client, 'streaming_sources', { provider_id: id });
  if (dependentSources > 0) throw new Error('This provider has dependent sources. Reassign or delete those sources before deleting the provider.');
  const { error } = await client.from('streaming_providers').delete().eq('id', id);
  if (error) throwRegistryError('Delete provider', error);
  invalidatePublicStreamingConfig();
}

export async function createSource(client: StreamingClient, input: SourceInsert) {
  const { data, error } = await client.from('streaming_sources').insert(input).select('*').single();
  if (error) throwRegistryError('Create source', error);
  invalidatePublicStreamingConfig();
  return data;
}

export async function updateSource(client: StreamingClient, id: string, input: SourceUpdate) {
  const { data, error } = await client.from('streaming_sources').update(input).eq('id', id).select('*').single();
  if (error) throwRegistryError('Update source', error);
  invalidatePublicStreamingConfig();
  return data;
}

export async function deleteSource(client: StreamingClient, id: string): Promise<void> {
  // Phase 8: safe global source deletion. streaming_default_sources and
  // streaming_provider_health intentionally ON DELETE CASCADE in the schema,
  // so default-source rows and health rows clear themselves. Anything ELSE
  // blocking the delete is an unknown future dependency and surfaces as a
  // useful admin error instead of a raw FK message.
  const { error } = await client.from('streaming_sources').delete().eq('id', id);
  if (error) {
    if (error.code === '23503') {
      throw new Error('This source is still referenced by another registry record. Remove that reference before deleting the source.');
    }
    throwRegistryError('Delete source', error);
  }
  invalidatePublicStreamingConfig();
}

// 2026-12-29 — the Categories feature was removed; the GLOBAL source
// ordering (streaming_sources.ordering) is the single ordering the player's
// source sheet follows and the admin Embed page repositions.
/**
 * Rewrites the GLOBAL ordering (streaming_sources.ordering) for the given
 * sources. `positions` must cover EXACTLY the current source set (no
 * missing rows, no unknown ids, no duplicate orderings); every value is a
 * non-negative integer (gaps stay permitted). Rows not in the payload are
 * rejected — the UI always submits the complete list.
 */
export async function reorderSourceOrderings(
  client: StreamingClient,
  positions: Array<{ sourceId: string; ordering: number }>,
): Promise<void> {
  const { data: current, error } = await client.from('streaming_sources').select('id').limit(1000);
  if (error) throwRegistryError('List sources', error);
  const currentIds = new Set((current ?? []).map((row) => row.id));
  const seenIds = new Set<string>();
  const seenOrderings = new Set<number>();
  if (positions.length !== currentIds.size) {
    throw new Error('The reposition must include every configured source exactly once.');
  }
  for (const entry of positions) {
    if (!currentIds.has(entry.sourceId)) {
      throw new Error('The reposition includes sources that do not exist.');
    }
    if (seenIds.has(entry.sourceId)) {
      throw new Error('The reposition includes a source more than once.');
    }
    if (!Number.isSafeInteger(entry.ordering) || entry.ordering < 0) {
      throw new Error('Ordering must be a non-negative whole number.');
    }
    if (seenOrderings.has(entry.ordering)) {
      throw new Error(`Duplicate ordering value ${entry.ordering}. Every source needs a distinct position.`);
    }
    seenIds.add(entry.sourceId);
    seenOrderings.add(entry.ordering);
  }
  for (const entry of positions) {
    const { error: updateError } = await client
      .from('streaming_sources')
      .update({ ordering: entry.ordering })
      .eq('id', entry.sourceId);
    if (updateError) throwRegistryError('Reorder sources', updateError);
  }
  invalidatePublicStreamingConfig();
}

// 2026-12-31 — RESTORED. Both were dropped by accident with the Categories
// removal slice (they sat between the category helpers and listAdminDefaults),
// which left upsertDefaultSource / setDefaultSourceSlots calling a function
// that no longer existed (svelte-check: "Cannot find name
// 'assertDefaultContentType'").
const VALID_DEFAULT_CONTENT_TYPES = new Set(['movie', 'series', 'anime', 'adult']);

function assertDefaultContentType(contentType: string): void {
  if (!VALID_DEFAULT_CONTENT_TYPES.has(contentType)) {
    throw new Error(`Invalid default content type '${contentType}'. Must be one of: movie, series, anime, adult.`);
  }
}

export async function listAdminDefaults(client: StreamingClient): Promise<StreamingDefaultRow[]> {
  const { data, error } = await client.from('streaming_default_sources').select('*').order('content_type');
  if (error) throwRegistryError('List default sources', error);
  return data ?? [];
}

export async function upsertDefaultSource(client: StreamingClient, contentType: string, sourceId: string): Promise<StreamingDefaultRow> {
  assertDefaultContentType(contentType);
  const input: StreamingDefaultInsert = { content_type: contentType, source_id: sourceId };
  const { data, error } = await client.from('streaming_default_sources').upsert(input, { onConflict: 'content_type' }).select('*').single();
  if (error) throwRegistryError('Upsert default source', error);
  invalidatePublicStreamingConfig();
  return data;
}

export async function clearDefaultSource(client: StreamingClient, contentType: string): Promise<void> {
  assertDefaultContentType(contentType);
  const { error } = await client.from('streaming_default_sources').delete().eq('content_type', contentType);
  if (error) throwRegistryError('Clear default source', error);
  invalidatePublicStreamingConfig();
}

// ----- MAVP-5 (Issue 6): ordered default-source slots (≤3 per category) -----

export async function listAdminDefaultSlots(client: StreamingClient): Promise<StreamingDefaultSlotRow[]> {
  const { data, error } = await client.from('streaming_default_source_slots').select('*').order('content_type').order('position');
  // MAVP-5 (Issue 6) deploy-ordering safety: until migration 20261107000000
  // is applied the slots read fails with the missing-relation shape — the
  // Admin page must still render (with an empty slots view) instead of 500.
  // Every OTHER error remains a hard, surfaced failure. SAVING slots while
  // the table is missing still fails loudly through setDefaultSourceSlots,
  // so the misconfiguration can never be silently accepted.
  if (error && !isMissingDefaultSlotsTableError(error)) throwRegistryError('List default source slots', error);
  return data ?? [];
}

/**
 * Validate the ORDERED default slots for one category before writing:
 * 1–3 entries, distinct source ids, known content type. The application
 * layer is the primary eligibility gate (active/enabled/public sources);
 * the database UNIQUE(content_type, source_id) + position CHECKs are the
 * second line of defense.
 */
function assertDefaultSlots(contentType: string, sourceIds: string[]): void {
  assertDefaultContentType(contentType);
  if (!Array.isArray(sourceIds) || sourceIds.length > 3) {
    throw new Error('A category takes at most three ordered default sources.');
  }
  if (sourceIds.length === 0) return; // empty = "no default" — valid state
  if (new Set(sourceIds).size !== sourceIds.length) {
    throw new Error('The ordered default sources must be distinct.');
  }
  if (sourceIds.some((id) => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
    throw new Error('Invalid default source selection.');
  }
}

/**
 * Replace the ordered default slots for one category with the given source
 * ids (position = array index + 1). Keeps the LEGACY single-default row in
 * sync with slot 1 (backward compatibility for every existing consumer of
 * `streaming_default_sources`): a filled primary slot upserts the legacy
 * row; an emptied category deletes it. A source assigned to a DIFFERENT
 * position within the same write is handled by deleting the category's
 * rows first, then inserting the new ordering (single write transaction
 * semantics are not available through the PostgREST builder — the delete
 * + insert pair is ordered and both invalidate the public config).
 */
export async function setDefaultSourceSlots(client: StreamingClient, contentType: string, sourceIds: string[]): Promise<StreamingDefaultSlotRow[]> {
  assertDefaultSlots(contentType, sourceIds);
  const deleteResult = await client.from('streaming_default_source_slots').delete().eq('content_type', contentType);
  if (deleteResult.error) throwRegistryError('Clear default source slots', deleteResult.error);
  let inserted: StreamingDefaultSlotRow[] = [];
  if (sourceIds.length) {
    const insertResult = await client
      .from('streaming_default_source_slots')
      .insert(sourceIds.map((sourceId, index) => ({ content_type: contentType, position: index + 1, source_id: sourceId })))
      .select('*');
    if (insertResult.error) throwRegistryError('Save default source slots', insertResult.error);
    inserted = insertResult.data ?? [];
  }
  // Legacy single-default mirror: keep streaming_default_sources aligned
  // with slot 1 so every pre-MAVP-5 consumer (and the public config's
  // `defaults` view) keeps seeing the primary choice.
  if (sourceIds.length) {
    const legacyResult = await client
      .from('streaming_default_sources')
      .upsert({ content_type: contentType, source_id: sourceIds[0] }, { onConflict: 'content_type' });
    if (legacyResult.error) throwRegistryError('Sync legacy default source', legacyResult.error);
  } else {
    const legacyDelete = await client.from('streaming_default_sources').delete().eq('content_type', contentType);
    if (legacyDelete.error) throwRegistryError('Clear legacy default source', legacyDelete.error);
  }
  invalidatePublicStreamingConfig();
  return inserted;
}
