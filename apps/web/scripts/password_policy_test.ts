/**
 * MAVERO — password policy regression suite.
 *
 * The free-plan replacement for Supabase's leaked-password protection: the
 * structural rules here plus the HIBP lookup in the sign-up action. These checks
 * pin the rules so a future edit cannot quietly weaken them.
 */

import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, validatePasswordPolicy } from '$lib/shared/password-policy';

let passed = 0;
let failed = 0;
function ok(condition: unknown, label: string) {
  if (condition) { passed += 1; console.log(`  ok ${passed} - ${label}`); }
  else { failed += 1; console.log(`  FAIL - ${label}`); }
}
const reason = (pw: string) => (validatePasswordPolicy(pw).ok ? '' : (validatePasswordPolicy(pw) as { reason: string }).reason);

console.log('\n§1 — accepted passwords');
{
  ok(validatePasswordPolicy('Vermilion#2026x').ok, '1a. a long mixed password is accepted');
  ok(validatePasswordPolicy('tR7$quiet-harbor-42').ok, '1b. a passphrase with symbols is accepted');
  ok(validatePasswordPolicy('Mavero!Stream2026').ok, '1c. the app name inside a strong password is fine (not the bare blocklist entry)');
}

console.log('\n§2 — length');
{
  ok(PASSWORD_MIN_LENGTH === 12, '2a. the minimum is 12 characters');
  ok(PASSWORD_MAX_LENGTH === 128, '2b. the maximum is 128 characters');
  ok(!validatePasswordPolicy('Sh0rt!').ok, '2c. a short password is rejected');
  ok(!validatePasswordPolicy('x'.repeat(PASSWORD_MAX_LENGTH + 1) + '1!').ok, '2d. an over-long password is rejected');
  ok(reason('Sh0rt!').includes(String(PASSWORD_MIN_LENGTH)), '2e. the length message states the requirement');
}

console.log('\n§3 — character classes');
{
  ok(!validatePasswordPolicy('alllettersandmore').ok, '3a. letters only is rejected');
  ok(!validatePasswordPolicy('123456789012345678').ok, '3b. digits only is rejected');
  ok(!validatePasswordPolicy('NoSymbolsHere12345').ok, '3c. a missing symbol is rejected');
  ok(reason('NoSymbolsHere12345').toLowerCase().includes('symbol'), '3d. the message names the missing symbol');
}

console.log('\n§4 — blocklist + repetition');
{
  ok(!validatePasswordPolicy('Password123!').ok, '4a. a blocklisted password is rejected even with a symbol');
  ok(!validatePasswordPolicy('mavero123!').ok, '4b. an app-branded weak password is rejected');
  ok(!validatePasswordPolicy('aaaaaaaaaa1!').ok, '4c. a repetitive password is rejected');
  ok(reason('Password123!').toLowerCase().includes('common'), '4d. the blocklist message explains why');
}

console.log('\n§5 — never echoes the password');
{
  const pw = 'Leaky#Password2026';
  const msg = reason(pw);
  ok(msg === '' || !msg.includes(pw), '5a. a failure message never contains the password');
}

console.log(`\nPassword policy: ${passed} passed, ${failed} failed (of ${passed + failed})`);
if (failed > 0) process.exitCode = 1;
