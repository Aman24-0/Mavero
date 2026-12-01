/**
 * Password policy (free-plan alternative to Supabase's leaked-password
 * protection, which is a Pro feature).
 *
 * PURE + testable (`scripts/password_policy_test.ts`). Two layers:
 *
 *   1. STRUCTURE — length + character classes + a small blocklist of the
 *      passwords that show up in every credential dump. Cheap, local, always on.
 *   2. LEAK LOOKUP — `checkPwnedPassword()` in `$lib/server/auth/hibp` asks
 *      HaveIBeenPwned's k-anonymity range API. Only the first 5 hex chars of the
 *      SHA-1 leave the server, so the password itself never leaves.
 */

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Passwords that must never be accepted, whatever the length. */
const BLOCKLIST = new Set([
  'password', 'password1', 'password123', 'password1234', 'passw0rd', 'p@ssw0rd', 'p@ssword123',
  'qwerty', 'qwerty123', 'qwertyuiop', '123456', '12345678', '123456789', '1234567890',
  'letmein', 'welcome', 'welcome1', 'admin', 'admin123', 'iloveyou', 'monkey',
  'dragon', 'football', 'baseball', 'sunshine', 'princess', 'abc123', 'master',
  'mavero', 'mavero123', 'maveroweb', 'changeme', 'trustno1', 'whatever',
]);

export type PasswordCheck = { ok: true } | { ok: false; reason: string };

/**
 * True when the password is a blocklisted word, ignoring the decoration people
 * wrap around it: `Password123!` → `password123`, `P@ssw0rd` → `pssw0rd`.
 * Two lookups (raw + alphanumerics-only) keep both spellings covered.
 */
function isBlocklisted(password: string): boolean {
  const lower = password.toLowerCase();
  if (BLOCKLIST.has(lower)) return true;
  const stripped = lower.replace(/[^a-z0-9]/g, '');
  return stripped.length > 0 && BLOCKLIST.has(stripped);
}

/**
 * Structural validation. Returns a user-facing reason on failure (the caller
 * shows it verbatim, so it must be actionable and must not echo the password).
 */
export function validatePasswordPolicy(password: string): PasswordCheck {
  if (typeof password !== 'string' || password.length === 0) {
    return { ok: false, reason: 'Enter a password.' };
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, reason: `Use at least ${PASSWORD_MIN_LENGTH} characters.` };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, reason: `Keep it under ${PASSWORD_MAX_LENGTH} characters.` };
  }
  if (!/[a-zA-Z]/.test(password)) {
    return { ok: false, reason: 'Include at least one letter.' };
  }
  if (!/[0-9]/.test(password)) {
    return { ok: false, reason: 'Include at least one number.' };
  }
  if (!/[^a-zA-Z0-9]/.test(password)) {
    return { ok: false, reason: 'Include at least one symbol (like ! or #).' };
  }
  if (isBlocklisted(password)) {
    return { ok: false, reason: 'That password is too common. Choose something unique.' };
  }
  // A single character repeated ("aaaaaaaaaa1!") passes the classes above —
  // reject the obvious repeats explicitly.
  if (new Set(password).size < 5) {
    return { ok: false, reason: 'That password is too repetitive. Mix it up.' };
  }
  return { ok: true };
}
