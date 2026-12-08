/**
 * Optimistic toggle helper — shared across all admin pages.
 *
 * Usage in a Svelte component:
 *   const toggle = createOptimisticToggle();
 *   // To flip a row:
 *   await toggle.run(id, currentEnabled, async () => {
 *     const fd = new FormData();
 *     fd.set('id', id);
 *     fd.set('enabled', String(!currentEnabled));
 *     const res = await fetch('?/setSourceEnabled', { method: 'POST', body: fd });
 *     return res.ok;
 *   });
 *
 * State:
 *   toggle.states[id] = boolean (the current optimistic state)
 *   toggle.inFlight[id] = boolean (request in progress)
 *   toggle.errors[id] = string | null (last error, cleared on next success)
 *
 * Behaviour:
 *   - flip IMMEDIATELY on call (optimistic)
 *   - disable double-taps while in flight
 *   - on success: keep the new state
 *   - on failure: revert to the old state + set error
 */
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
    request: () => Promise<boolean>,
  ): Promise<void> {
    if (inFlight[id]) return; // disable double-taps
    const oldState = currentEnabled;
    states[id] = !oldState; // optimistic flip
    inFlight[id] = true;
    errors[id] = null;
    try {
      const ok = await request();
      if (!ok) {
        states[id] = oldState; // revert
        errors[id] = 'Failed to update — reverted.';
      }
    } catch {
      states[id] = oldState; // revert
      errors[id] = 'Network error — reverted.';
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
