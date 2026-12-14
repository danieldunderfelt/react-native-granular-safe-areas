import {
  cloneElement,
  createElement,
  isValidElement,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { selectHeaderItems } from './headerOverflow';
import type { UseSystemHeaderItemsOptions } from './systemHeader';

/**
 * What items or options show, as a string: everything but their functions (handlers), which are called through to
 * the latest ones instead. React elements count by their type, key and props, so an element in a custom item that
 * gets new props (a badge's count, say) sets the header again, and an inline one whose props are the same doesn't.
 */
export function shapeKey(value: unknown): string {
  const elements = new Map<unknown, number>();
  return (
    JSON.stringify(value ?? null, (_key, v: unknown) => {
      if (typeof v === 'function') return '[function]';
      if (typeof v === 'bigint') return `${v}n`;
      if (isElement(v)) {
        const type = v.type as { displayName?: string; name?: string } | string;
        let id = elements.get(v.type);
        if (id === undefined) elements.set(v.type, (id = elements.size));
        // Nested elements in the props (children) are described in turn by this replacer.
        return [
          `[element ${typeof type === 'string' ? type : (type?.displayName ?? type?.name ?? id)} ${String(v.key)}]`,
          elementProps(v.props),
        ];
      }
      return v;
    }) ?? ''
  );
}

function isElement(
  value: unknown
): value is { type: unknown; key: unknown; props?: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    'type' in value
  );
}

/**
 * An element's props as data `shapeKey` can describe: arrays and plain objects copied, elements and primitives kept,
 * and anything else (an instance of a class, such as an animated value or a native view) standing for itself by its
 * class's name. Leaves out `ref`, whose `current` changes once mounted without changing what shows, and cuts cycles.
 */
function elementProps(props: unknown): unknown {
  const ancestors = new Set<object>();
  const copy = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null || isElement(value)) {
      return value;
    }
    if (ancestors.has(value)) return '[circular]';
    if (!Array.isArray(value) && !isPlainObject(value)) {
      return `[object ${value.constructor?.name ?? 'Object'}]`;
    }
    ancestors.add(value);
    const out = Array.isArray(value)
      ? value.map(copy)
      : Object.fromEntries(
          Object.entries(value).map(([key, item]) => [key, copy(item)])
        );
    ancestors.delete(value);
    return out;
  };
  if (!isPlainObject(props)) return copy(props);
  const { ref: _ref, ...rest } = props;
  return 'ref' in props ? [copy(rest), '[ref]'] : copy(rest);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || isElement(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

type Subscribe = (listener: () => void) => () => void;
type Read = () => unknown;

// React Navigation can keep a renderer's result mounted across screen updates.
// Notify just that subtree when its ref or rendered fallback content changes.
function LiveElement({
  read,
  subscribe,
  render,
}: {
  read: Read;
  subscribe: Subscribe;
  render: (value: unknown) => ReactNode;
}) {
  return render(useSyncExternalStore(subscribe, read, read));
}

function itemKey(item: unknown) {
  if (!isPlainObject(item)) return shapeKey(item);
  const { identifier, key, id, type, label, element } = item;
  const identity =
    identifier ?? key ?? id ?? (isValidElement(element) ? element.key : null);
  return shapeKey([type, identity ?? [label, item.icon, item.description]]);
}

// A menu might already be open when the list is rearranged, a button moves
// into overflow or the action is deleted. Never dispatch to a replacement.
function readItem(item: unknown, read: Read): Read {
  const key = itemKey(item);
  return () => {
    const current: unknown = read();
    if (!Array.isArray(current)) return undefined;
    if (current.includes(item)) return item;
    const matches = current.filter(
      (candidate: unknown) => itemKey(candidate) === key
    );
    if (matches.length === 1) return matches[0];
    const exact = matches.filter(
      (candidate: unknown) => shapeKey(candidate) === shapeKey(item)
    );
    return exact.length === 1 ? exact[0] : undefined;
  };
}

function forward(
  value: unknown,
  read: Read,
  subscribe: Subscribe | undefined,
  ancestors: Set<object>
): unknown {
  if (typeof value === 'function') {
    return (...args: unknown[]) => {
      const current = read();
      if (typeof current !== 'function') return undefined;
      const result: unknown = current(...args);
      if (!subscribe || !isValidElement(result)) return result;
      return createElement(LiveElement, {
        read,
        subscribe,
        render: (fn) =>
          fn === current
            ? result
            : typeof fn === 'function'
              ? fn(...args)
              : null,
      });
    };
  }
  if (value === null || typeof value !== 'object' || ancestors.has(value))
    return value;
  ancestors.add(value);
  let result: unknown = value;
  if (isValidElement<Record<string, unknown>>(value)) {
    if (subscribe && 'ref' in value.props) {
      result = createElement(LiveElement, {
        key: value.key,
        read,
        subscribe,
        render: (element) => (isValidElement(element) ? element : null),
      });
    } else {
      const readProps = () => {
        const element = read();
        return isValidElement(element) ? element.props : undefined;
      };
      const props = forward(value.props, readProps, subscribe, ancestors);
      if (props !== value.props && isPlainObject(props))
        result = cloneElement(value, props);
    }
  } else if (Array.isArray(value)) {
    result = value.map((child: unknown) =>
      forward(child, readItem(child, read), subscribe, ancestors)
    );
  } else if (isPlainObject(value)) {
    let copy: Record<string, unknown> | undefined;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'ref') continue;
      const next = forward(
        child,
        () => {
          const parent = read();
          if (!isPlainObject(parent) || parent.disabled === true)
            return undefined;
          return parent[key];
        },
        subscribe,
        ancestors
      );
      if (next !== child) {
        copy ??= { ...value };
        copy[key] = next;
      }
    }
    result = copy ?? value;
  }
  ancestors.delete(value);
  return result;
}

/** Preserve native-stack's generic item shape, replacing only callback implementations. */
export function withLatestHandlers<T>(
  items: readonly T[],
  latest: () => readonly unknown[] | undefined,
  subscribe?: Subscribe
): T[] {
  return items.map(
    (item) => forward(item, readItem(item, latest), subscribe, new Set()) as T
  );
}

type HeaderOptions = UseSystemHeaderItemsOptions<unknown, object>;

/** Only committed renders may supply callbacks to a navigator or a mock press. */
export function createHeaderHandlers() {
  let options: HeaderOptions = {};
  let active = false;
  const listeners = new Set<() => void>();
  const subscribe: Subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  function wrap(side: 'headerLeftItems' | 'headerRightItems') {
    const items = options[side];
    return (
      items &&
      withLatestHandlers(
        items,
        () => (active ? options[side] : undefined),
        subscribe
      )
    );
  }
  return {
    commit(next: HeaderOptions, enabled: boolean) {
      options = next;
      active = enabled;
      for (const listener of listeners) listener();
    },
    deactivate() {
      active = false;
    },
    items(autoBudget: number | null) {
      // Bind actions to their original items before any menu conversion.
      return selectHeaderItems(
        {
          maxVerticalItems: options.maxVerticalItems,
          overflowMenu: options.overflowMenu,
          headerLeftItems: wrap('headerLeftItems'),
          headerRightItems: wrap('headerRightItems'),
        },
        autoBudget
      );
    },
    fallback() {
      const value = forward(
        options.fallback,
        () => options.fallback,
        subscribe,
        new Set()
      );
      return value && typeof value === 'object' ? value : undefined;
    },
  };
}
