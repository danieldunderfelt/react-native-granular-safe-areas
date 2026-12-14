import { useCallback, useState } from 'react';

type Hold = {
  /** The controls stay shown although `enabled` is off. */
  held: boolean;
  /** The controls were shown with `enabled` on, the last time it was looked at. */
  wasShown: boolean;
};

const NOT_HELD: Hold = { held: false, wasShown: false };

/**
 * The hold after a render with these inputs. Returns `hold` itself when nothing changes, and is idempotent (applying
 * it to its own result changes nothing), so setting it while rendering settles after one extra render.
 */
function nextHold(
  hold: Hold,
  enabled: boolean,
  available: boolean,
  canRelease: boolean
): Hold {
  let { held, wasShown } = hold;
  if (!available) {
    held = false;
    wasShown = false;
  } else if (enabled) {
    held = false;
    wasShown = true;
  } else if (canRelease) {
    held = false;
    wasShown = false;
  } else if (wasShown) {
    held = true;
    wasShown = false;
  }
  return held === hold.held && wasShown === hold.wasShown
    ? hold
    : { held, wasShown };
}

/**
 * Whether the system shows its controls (its back button, or the header items in the vertical bar), held on while
 * they'd otherwise jump to the app's own buttons mid-transition.
 *
 * They show while `available` (the system has a place for them) and `enabled`. When `enabled` turns off while they
 * show and `canRelease` is false (for example `enabled={isFocused}` as a route blurs or a modal opens over it), they
 * stay shown until `canRelease` is true on a later render or `release()` is called, so they don't move while the user
 * still sees the screen. `available` turning off ends the hold at once: the system has no place for them any more.
 *
 * The hold is derived from the previous render's inputs and updated while rendering, as React documents for state
 * that depends on previous props. Unlike a ref written during render, that is safe under StrictMode's double renders
 * and in concurrent renders that React throws away: an update made while rendering is dropped with its render.
 */
export function useHeldShown(
  enabled: boolean,
  available: boolean,
  canRelease: boolean
): { shown: boolean; held: boolean; release: () => void } {
  const [hold, setHold] = useState(NOT_HELD);
  const next = nextHold(hold, enabled, available, canRelease);
  if (next !== hold) setHold(next);
  const release = useCallback(
    () => setHold((current) => (current.held ? NOT_HELD : current)),
    []
  );
  return {
    shown: available && (enabled || next.held),
    held: next.held,
    release,
  };
}
