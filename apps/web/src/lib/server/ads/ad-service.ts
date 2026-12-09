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

// ----- ad_settings: the master on/off switch (singleton id=1) -----

export async function getAdsEnabled(client: SupabaseClient): Promise<boolean> {
  const { data, error } = await client
    .from('ad_settings')
    .select('ads_enabled')
    .eq('id', 1)
    .maybeSingle();
  if (error || !data) return true; // fail-open: ads ON when the row is missing
  return Boolean(data.ads_enabled);
}

export async function setAdsEnabled(admin: SupabaseAdminClient, enabled: boolean): Promise<boolean> {
  const { error } = await admin
    .from('ad_settings')
    .upsert({ id: 1, ads_enabled: enabled, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  if (error) throwAdError('Set ads_enabled', error);
  return enabled;
}

// ----- ad_slot_status: live fill outcome per placement -----

export type AdSlotStatusRow = {
  placement: string;
  status: string;
  detail: string | null;
  height: number | null;
  updated_at: string;
};

export async function listSlotStatuses(admin: SupabaseAdminClient): Promise<AdSlotStatusRow[]> {
  const { data, error } = await admin
    .from('ad_slot_status')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throwAdError('List slot statuses', error);
  return (data ?? []) as AdSlotStatusRow[];
}

export async function reportSlotStatus(
  admin: SupabaseAdminClient,
  placement: string,
  status: string,
  detail: string | null,
  height: number | null = null,
): Promise<void> {
  const { error } = await admin
    .from('ad_slot_status')
    .upsert(
      { placement, status, detail, height, updated_at: new Date().toISOString() },
      { onConflict: 'placement' },
    );
  if (error) throwAdError('Report slot status', error);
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

/**
 * FIX 4: load EVERY user (service-role Auth API) with a LEFT JOIN to
 * ad_free_subscriptions. A user with NO subscription row still appears
 * (status=null, expires_at=null) so the owner can activate their own
 * account. Returns: user_id, email, created_at, status, expires_at,
 * started_at, amount_paise, note, updated_at.
 */
export type AdminUserWithSubscription = {
  user_id: string;
  email: string | null;
  created_at: string | null;
  status: string | null;
  expires_at: string | null;
  started_at: string | null;
  amount_paise: number;
  note: string | null;
  updated_at: string | null;
};

export async function listUsersWithSubscriptions(admin: SupabaseAdminClient): Promise<AdminUserWithSubscription[]> {
  // Fetch all users (Auth API) + all subscription rows concurrently.
  const [usersResult, subsResult] = await Promise.all([
    admin.auth.admin.listUsers(),
    admin.from('ad_free_subscriptions').select('*'),
  ]);
  if (usersResult.error) throwAdError('List users', usersResult.error);
  const subsByUserId = new Map<string, AdSubscriptionRow>();
  for (const row of (subsResult.data ?? []) as AdSubscriptionRow[]) {
    subsByUserId.set(row.user_id, row);
  }
  const users = usersResult.data?.users ?? [];
  return users.map((u) => {
    const sub = subsByUserId.get(u.id);
    return {
      user_id: u.id,
      email: u.email ?? null,
      created_at: u.created_at ?? null,
      status: sub?.status ?? null,
      expires_at: sub?.expires_at ?? null,
      started_at: sub?.started_at ?? null,
      amount_paise: sub?.amount_paise ?? 2900,
      note: sub?.note ?? null,
      updated_at: sub?.updated_at ?? null,
    };
  });
}

/** Back-compat alias (the old name returned only users WITH a subscription). */
export async function listAllSubscriptions(admin: SupabaseAdminClient): Promise<AdminSubscriptionView[]> {
  const rows = await listUsersWithSubscriptions(admin);
  return rows
    .filter((r) => r.status !== null)
    .map((r) => ({
      user_id: r.user_id,
      status: r.status as string,
      amount_paise: r.amount_paise,
      started_at: r.started_at,
      expires_at: r.expires_at,
      note: r.note,
      updated_at: r.updated_at as string,
      email: r.email,
    }));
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
