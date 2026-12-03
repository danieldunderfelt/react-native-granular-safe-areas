import { useRef, useSyncExternalStore } from 'react';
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

type Selection<S, T> = {
  source: S;
  selector: (source: S) => T;
  value: T;
};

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
  const last = useRef<Selection<S, T> | null>(null);
  const select = selector ?? (identity as (source: S) => T);
  const getSelection = (): T => {
    const source = pick(store.getSnapshot());
    const previous = last.current;
    if (previous && previous.source === source) {
      if (previous.selector === select) return previous.value;
    }
    const next = select(source);
    const value =
      previous && isEqual(previous.value, next) ? previous.value : next;
    last.current = { source, selector: select, value };
    return value;
  };
  return useSyncExternalStore(store.subscribe, getSelection, getSelection);
}

function identity<T>(value: T): T {
  return value;
}
