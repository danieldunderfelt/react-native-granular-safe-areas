// Multiple bundled copies and Fast Refresh share a native registry on the same surface.
// Share only the counter, never callbacks or stores. Zero is reserved for the window.
const counter = Symbol.for('react-native-granular-safe-areas.native-id');
const runtime = globalThis as typeof globalThis & { [counter]?: number };

export function nextNativeId() {
  const previous = runtime[counter] ?? 0;
  const next = previous === 0x7fffffff ? 1 : previous + 1;
  runtime[counter] = next;
  return next;
}

/**
 * An id for app UI drawn from JS (an accessory, the vertical bar back button), for the regions it takes. Native views
 * register under it, so other views can tell whether it's drawn on top of them. Negative, so it never collides with
 * the ids the native side gives UIKit bars.
 */
export function createOwnerId(): number {
  return -nextNativeId();
}
