import type { GranularSafeAreaStore } from './store';

const stores = new Set<GranularSafeAreaStore>();
const storeObservers = new Set<(store: GranularSafeAreaStore) => void>();

/** Keeps track of a store for {@link refreshSafeAreas}. Returns the function that stops. */
export function registerStore(store: GranularSafeAreaStore): () => void {
  stores.add(store);
  for (const observer of storeObservers) observer(store);
  return () => {
    stores.delete(store);
  };
}

/**
 * Calls `observer` with every store kept track of now, and with each one that comes after, until the returned
 * function is called: for what applies to every store, such as the diagnostics hook's fallback.
 */
export function observeStores(
  observer: (store: GranularSafeAreaStore) => void
): () => void {
  storeObservers.add(observer);
  for (const store of stores) observer(store);
  return () => {
    storeObservers.delete(observer);
  };
}

/**
 * Re-reads the OS UI right away. Changes are picked up on their own, but some only within a second, such as bars
 * appearing after navigation; call this right after your own navigation to pick them up straight away.
 */
export function refreshSafeAreas() {
  for (const store of stores) store.requestRefresh();
}
