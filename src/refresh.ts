import type { GranularSafeAreaStore } from './store';

type StoreObserver = (
  store: GranularSafeAreaStore,
  registered: boolean
) => void;

const stores = new Set<GranularSafeAreaStore>();
const storeObservers = new Set<StoreObserver>();

type Refresh = { at: number; timer: ReturnType<typeof setTimeout> };
const scheduled = new WeakMap<GranularSafeAreaStore, Refresh>();

/** Coalesce refreshes and keep them tied to the lifetime of the provider. */
export function scheduleRefresh(
  store: GranularSafeAreaStore,
  at: number,
  refresh: () => void
) {
  const pending = scheduled.get(store);
  if (pending) {
    if (pending.at <= at) return;
    clearTimeout(pending.timer);
  }
  const timer = setTimeout(
    () => {
      scheduled.delete(store);
      refresh();
    },
    Math.max(0, at - Date.now())
  );
  scheduled.set(store, { at, timer });
}

/** When a store changes windows or starts/stops mocking, re-evaluate existing claims. */
export function storeEligibilityChanged(store: GranularSafeAreaStore) {
  if (stores.has(store)) {
    for (const observer of storeObservers) observer(store, true);
  }
}

export function registerStore(store: GranularSafeAreaStore): () => void {
  stores.add(store);
  storeEligibilityChanged(store);
  return () => {
    if (!stores.delete(store)) return;
    const pending = scheduled.get(store);
    if (pending) {
      clearTimeout(pending.timer);
      scheduled.delete(store);
    }
    for (const observer of storeObservers) observer(store, false);
  };
}

/** A balanced registration stream. No observer has to retain the stores it sees. */
export function observeStores(observer: StoreObserver): () => void {
  storeObservers.add(observer);
  for (const store of stores) observer(store, true);
  return () => {
    if (!storeObservers.delete(observer)) return;
    for (const store of stores) observer(store, false);
  };
}

/**
 * Re-reads the OS UI right away. Changes are picked up on their own, but some only within a second, such as bars
 * appearing after navigation; call this right after your own navigation to pick them up straight away.
 */
export function refreshSafeAreas() {
  for (const store of stores) store.requestRefresh();
}
