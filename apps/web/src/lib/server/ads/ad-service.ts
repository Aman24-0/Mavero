/**
 * Ad slots + ad-free subscriptions — service layer.
 *
 * ad_slots: the admin edits these (service-role writes); the public reads
 * enabled rows (RLS-gated). The AdSlot component fetches enabled slots via
 * the public /api/ads/slots endpoint (listEnabledAdSlots below, using the
 * anon/authenticated client).
 *
 * ad_free_subscriptions: the owner activates 30 days from /admin/subscriptions
 * (service-role writes) to test ads-off WITHOUT a payment gateway. A user
 * reads their own row (RLS-gated); hasActiveAdFree checks status='active'
 * AND expires_at > now().
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SupabaseAdminClient } from '$lib/server/supabase/admin';

export type AdSlotRow = {
  id: string;
  placement: string;
  kind: string;
  provider: string;
  slot_key: string;
  script_url: string;
  container_id: string | null;
  width: number | null;
  height: number | null;
  enabled: boolean;
  weight: number;
  notes: string | null;
  updated_at: string;
};

export type AdSubscriptionRow = {
  user_id: string;
  status: string;
  amount_paise: number;
  started_at: string | null;
  expires_at: string | null;
  note: string | null;
  updated_at: string;
};

/** The shape the AdSlot component consumes (enabled rows only, public). */
export type PublicAdSlot = Pick<
  AdSlotRow,
  'placement' | 'kind' | 'slot_key' | 'script_url' | 'container_id' | 'width' | 'height'
>;

function throwAdError(label: string, error: unknown): never {
  const msg = error instanceof Error ? error.message : 'unknown error';
  throw new Error(`${label}: ${msg}`);
}

// ----- ad_slots: public read (anon/authenticated, RLS-gated to enabled) -----

export async function listEnabledAdSlots(client: SupabaseClient): Promise<PublicAdSlot[]> {
  const { data, error } = await client
    .from('ad_slots')
    .select('placement,kind,slot_key,script_url,container_id,width,height')
    .eq('enabled', true)
    .order('placement');
  if (error) throwAdError('List enabled ad slots', error);
  return (data ?? []) as PublicAdSlot[];
}

// ----- ad_slots: admin read (service-role, all rows incl. disabled) -----

export async function listAllAdSlots(admin: SupabaseAdminClient): Promise<AdSlotRow[]> {
  const { data, error } = await admin
    .from('ad_slots')
    .select('*')
    .order('placement');
  if (error) throwAdError('List ad slots', error);
  return (data ?? []) as AdSlotRow[];
}

export async function updateAdSlot(
  admin: SupabaseAdminClient,
  placement: string,
  patch: Partial<Pick<AdSlotRow, 'slot_key' | 'script_url' | 'container_id' | 'width' | 'height' | 'enabled' | 'kind' | 'notes'>>,
): Promise<AdSlotRow> {
  const { data, error } = await admin
    .from('ad_slots')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('placement', placement)
    .select('*')
    .single();
  if (error) throwAdError('Update ad slot', error);
  return data as AdSlotRow;
}

// ----- ad_free_subscriptions -----

/**
 * Whether the given user has an ACTIVE ad-free subscription (status='active'
 * AND expires_at in the future). Used by the root layout to set
 * hasActiveAdFree in SSR data — the toggle state comes from the server,
 * never localStorage.
 */
export async function hasActiveAdFree(client: SupabaseClient, userId: string): Promise<boolean> {
  const { data, error } = await client
    .from('ad_free_subscriptions')
    .select('status,expires_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return false; // fail-closed: ads show on a lookup error
  if (!data) return false;
  if (data.status !== 'active') return false;
  if (!data.expires_at) return false;
  return new Date(data.expires_at).getTime() > Date.now();
}

/** The logged-in user's own subscription row (RLS-gated). */
export async function getOwnSubscription(
  client: SupabaseClient,
  userId: string,
): Promise<AdSubscriptionRow | null> {
  const { data, error } = await client
    .from('ad_free_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) return null;
  return (data as AdSubscriptionRow) ?? null;
}

// ----- admin subscription management (service-role) -----

export type AdminSubscriptionView = AdSubscriptionRow & { email: string | null };

export async function listAllSubscriptions(admin: SupabaseAdminClient): Promise<AdminSubscriptionView[]> {
  const { data, error } = await admin
    .from('ad_free_subscriptions')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throwAdError('List subscriptions', error);
  const rows = (data ?? []) as AdSubscriptionRow[];
  if (rows.length === 0) return [];
  // Resolve emails via the admin Auth API (service-role).
  const { data: usersData, error: usersError } = await admin.auth.admin.listUsers();
  if (usersError) {
    // Still return the rows — email is best-effort, never a hard failure.
    return rows.map((r) => ({ ...r, email: null }));
  }
  const emailById = new Map<string, string | null>();
  for (const u of usersData.users ?? []) {
    emailById.set(u.id, u.email ?? null);
  }
  return rows.map((r) => ({ ...r, email: emailById.get(r.user_id) ?? null }));
}

/** Activate 30 days from now (status='active', expires_at = now + 30 days). */
export async function activateSubscription30(
  admin: SupabaseAdminClient,
  userId: string,
): Promise<AdSubscriptionRow> {
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const { data, error } = await admin
    .from('ad_free_subscriptions')
    .upsert(
      {
        user_id: userId,
        status: 'active',
        amount_paise: 2900,
        started_at: now.toISOString(),
        expires_at: expires.toISOString(),
        updated_at: now.toISOString(),
        note: 'Activated by admin (30 days)',
      },
      { onConflict: 'user_id' },
    )
    .select('*')
    .single();
  if (error) throwAdError('Activate subscription', error);
  return data as AdSubscriptionRow;
}

/** Cancel: status='expired' (ads return automatically). */
export async function cancelSubscription(
  admin: SupabaseAdminClient,
  userId: string,
): Promise<AdSubscriptionRow> {
  const { data, error } = await admin
    .from('ad_free_subscriptions')
    .update({ status: 'expired', updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error) throwAdError('Cancel subscription', error);
  return data as AdSubscriptionRow;
}
