let nextBackButtonId = 1;

/**
 * An id for a back button's registration with a store. It is unique across every store, not just within one, so a
 * button whose store changes while it stays mounted (a scope inserted or removed above it) can't take over the id of
 * another button already registered in its new store.
 */
export function createBackButtonId(): number {
  return nextBackButtonId++;
}
