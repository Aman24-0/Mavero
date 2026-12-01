/**
 * HaveIBeenPwned k-anonymity lookup (server-only).
 *
 * Supabase's built-in "leaked password protection" is a Pro feature, so this is
 * the free equivalent: SHA-1 the password locally, send only the FIRST 5 hex
 * characters to `api.pwnedpasswords.com/range/<prefix>`, and check whether the
 * remaining 35 characters appear in the returned list. The password itself never
 * leaves the server, and the API never learns which one we asked about.
 *
 * FAIL-OPEN BY DESIGN: if the API is slow or down we ACCEPT the password (the
 * structural policy in `$lib/shared/password-policy` still applies). Blocking
 * sign-ups because a third party is unreachable would be worse than the risk.
 */

import { createHash } from 'node:crypto';

const API = 'https://api.pwnedpasswords.com/range/';
const TIMEOUT_MS = 2_500;

export type PwnedResult = { pwned: boolean; count: number; checked: boolean };

export async function checkPwnedPassword(password: string): Promise<PwnedResult> {
  if (!password) return { pwned: false, count: 0, checked: false };
  const hash = createHash('sha1').update(password).digest('hex').toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${API}${prefix}`, {
      // `Add-Padding` makes the response size independent of the prefix.
      headers: { 'user-agent': 'mavero-password-check', 'Add-Padding': 'true' },
      signal: controller.signal,
    });
    if (!response.ok) return { pwned: false, count: 0, checked: false };
    const body = await response.text();
    for (const line of body.split('\n')) {
      const [hashSuffix, countRaw] = line.trim().split(':');
      if (hashSuffix && hashSuffix.toUpperCase() === suffix) {
        const count = Number.parseInt(countRaw ?? '0', 10);
        return { pwned: true, count: Number.isFinite(count) ? count : 1, checked: true };
      }
    }
    return { pwned: false, count: 0, checked: true };
  } catch {
    // Network/timeout → accept (fail-open) but report that we did not check.
    return { pwned: false, count: 0, checked: false };
  } finally {
    clearTimeout(timer);
  }
}
