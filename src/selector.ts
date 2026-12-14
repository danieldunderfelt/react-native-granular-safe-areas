import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { GranularSafeAreaSnapshot, GranularSafeAreaStore } from './store';

/** Shallow equality: `Object.is`, or arrays and plain objects whose items or own keys are all `Object.is`. */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a === null ||
    b === null
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, i) => Object.is(item, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) && Object.is(a[key], b[key])
  );
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * A part of a store's snapshot: `pick` takes the part out of it, and the optional `selector` what the caller wants
 * from that. Re-renders only when the result changes by `isEqual` (shallow by default). Safe with inline selectors
 * that build a new object on every call: while the result is equal, the previous one is returned, so
 * `useSyncExternalStore` always sees a stable value.
 */
export function useStoreSelector<S, T>(
  store: GranularSafeAreaStore,
  pick: (snapshot: GranularSafeAreaSnapshot) => S,
  selector: ((source: S) => T) | undefined,
  isEqual: (a: T, b: T) => boolean = shallowEqual
): T {
  // Keep the cache local to this render's selector. An interrupted render must
  // never replace the cache used by the current tree's subscription.
  const committed = useRef<{ value: T } | null>(null);
  const getSelection = useMemo(() => {
    const select = selector ?? (identity as (source: S) => T);
    let last: { source: S; value: T } | undefined;
    return () => {
      const source = pick(store.getSnapshot());
      if (last && Object.is(last.source, source)) return last.value;
      const next = select(source);
      const previous = last ?? committed.current;
      const value =
        previous && isEqual(previous.value, next) ? previous.value : next;
      last = { source, value };
      return value;
    };
  }, [store, pick, selector, isEqual]);
  const value = useSyncExternalStore(
    store.subscribe,
    getSelection,
    getSelection
  );
  useLayoutEffect(() => {
    committed.current = { value };
  }, [value]);
  return value;
}

function identity<T>(value: T): T {
  return value;
}
