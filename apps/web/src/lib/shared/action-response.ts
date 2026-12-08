/**
 * Unwrap a SvelteKit form-action `fetch('?/action')` response.
 *
 * SvelteKit WRAPS action returns in an envelope:
 *   success → { type: 'success', status: 200, data: { ok: true, message: '…' } }
 *   failure → { type: 'failure', status: 400, data: { message: '…' } }
 *   redirect → { type: 'redirect', status: 303, location: '…' }
 *
 * Every admin client that did `const json = await res.json(); if (json.ok)` was
 * reading the ENVELOPE, not the payload — `json.ok` is always undefined, so
 * successful mutations reported failure. This helper reads the envelope once
 * and returns a flat `{ ok, message, data }` so call sites never touch the
 * raw wrapped shape again.
 *
 * `ok` is true ONLY when the HTTP status is 2xx AND the payload does not
 * explicitly say `ok: false`. This makes it work for actions that return
 * `{ ok: true }`, `{ ok: false }`, or a bare `{ notice }` (no `ok` field —
 * treated as success when HTTP is ok).
 */
export interface ActionPayload {
  ok?: boolean;
  message?: string;
  error?: string;
  notice?: string;
  [key: string]: unknown;
}

export interface ActionEnvelope {
  type?: 'success' | 'failure' | 'redirect' | 'error';
  status?: number;
  data?: ActionPayload;
  location?: string;
}

export interface UnwrappedAction {
  ok: boolean;
  message?: string;
  data?: ActionPayload;
}

export async function unwrapAction(res: Response): Promise<UnwrappedAction> {
  const body = (await res.json().catch(() => ({}))) as ActionEnvelope | ActionPayload;
  // If the body has a `data` field AND a `type` field, it is a SvelteKit
  // envelope — unwrap it. Otherwise treat the body itself as the payload
  // (plain JSON API endpoints, or already-unwrapped responses).
  const isEnvelope =
    body && typeof body === 'object' && 'data' in body && 'type' in (body as ActionEnvelope);
  const payload = (isEnvelope ? (body as ActionEnvelope).data : (body as ActionPayload)) ?? {};
  const ok = res.ok && payload.ok !== false;
  const message = payload.message ?? payload.error ?? payload.notice;
  return { ok, message, data: payload };
}
