/**
 * Optimistic toggle helper — shared across all admin pages.
 *
 * Usage in a Svelte component:
 *   const toggle = createOptimisticToggle();
 *   // To flip a row — return the unwrapped action result so the helper can
 *   // surface the server's error message on failure:
 *   await toggle.run(id, currentEnabled, async () => {
 *     const fd = new FormData();
 *     fd.set('id', id);
 *     fd.set('enabled', String(!currentEnabled));
 *     const res = await fetch('?/setSourceEnabled', { method: 'POST', body: fd });
 *     return unwrapAction(res); // { ok, message? }
 *   });
 *   // A bare boolean still works (back-compat): true = success.
 *
 * State:
 *   toggle.states[id] = boolean (the current optimistic state)
 *   toggle.inFlight[id] = boolean (request in progress)
 *   toggle.errors[id] = string | null (last error, cleared on next success)
 *
 * Behaviour:
 *   - flip IMMEDIATELY on call (optimistic)
 *   - disable double-taps while in flight
 *   - on success: KEEP the new state (the override stays until server data
 *     arrives with the same value — no invalidateAll needed)
 *   - on failure: revert to the old state + set the row error (uses the
 *     server's message when the request returns one)
 */
export type ToggleResult = boolean | { ok: boolean; message?: string };

export function createOptimisticToggle() {
  let states = $state<Record<string, boolean>>({});
  let inFlight = $state<Record<string, boolean>>({});
  let errors = $state<Record<string, string | null>>({});

  function init(id: string, enabled: boolean) {
    states[id] = enabled;
    errors[id] = null;
  }

  async function run(
    id: string,
    currentEnabled: boolean,
    request: () => Promise<ToggleResult>,
  ): Promise<void> {
    if (inFlight[id]) return; // disable double-taps
    const oldState = currentEnabled;
    states[id] = !oldState; // optimistic flip
    inFlight[id] = true;
    errors[id] = null;
    try {
      const result = await request();
      const ok = typeof result === 'boolean' ? result : result?.ok === true;
      if (!ok) {
        states[id] = oldState; // revert
        const msg = typeof result === 'object' && result?.message ? result.message : '';
        errors[id] = msg || 'Failed to update — reverted.';
      }
    } catch (e) {
      states[id] = oldState; // revert
      errors[id] = e instanceof Error && e.message ? e.message : 'Network error — reverted.';
    } finally {
      inFlight[id] = false;
    }
  }

  return {
    get states() { return states; },
    get inFlight() { return inFlight; },
    get errors() { return errors; },
    init,
    run,
  };
}
