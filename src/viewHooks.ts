import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type Ref,
} from 'react';
import type { HostInstance, StyleProp, ViewStyle } from 'react-native';
import { DEFAULT_AVOID, ZERO_INSETS } from './geometry';
import type { Edge, EdgeInsets, SafeAreaRegionKind } from './types';
import type { GranularSafeAreaStore } from './store';
import type { AccessoryOptions } from './accessory';
import { useStableInsets } from './childInsets';
import { createOwnerId } from './owners';
import { ownEdgeNumbers } from './style';

export function useAvoidList(
  avoid: readonly SafeAreaRegionKind[] = DEFAULT_AVOID
) {
  const key = avoid.join(',');
  // Inline lists are common. Keep the actual list, including an explicit empty one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => avoid, [key]);
}

/**
 * The accessory options for an `accessory` prop: an owner id made once for the component, and the edge. `undefined`
 * when it isn't an accessory, so turning it off takes its region out of the store.
 */
export function useAccessoryOption(
  accessory: boolean | Edge | undefined
): AccessoryOptions | undefined {
  const [owner] = useState(createOwnerId);
  const enabled = accessory !== undefined && accessory !== false;
  const edge = typeof accessory === 'string' ? accessory : undefined;
  return useMemo(
    () => (enabled ? { owner, edge } : undefined),
    [enabled, owner, edge]
  );
}

/** The view's own numeric padding from `style` (when `enabled`), stable while its four edge values don't change. */
export function useOwnPadding(
  style: StyleProp<ViewStyle> | undefined,
  enabled: boolean,
  override?: EdgeInsets
): EdgeInsets {
  return useStableInsets(
    override ?? (enabled ? ownEdgeNumbers(style, 'padding') : ZERO_INSETS)
  );
}

/**
 * How far translating a view by `insets` (`mode="offset"`) moved its edges, as margins: what a view filling it takes
 * out of what it measures, so the offset doesn't feed back into the insets.
 */
export function offsetCorrection(insets: EdgeInsets): EdgeInsets {
  const dx = insets.left - insets.right;
  const dy = insets.top - insets.bottom;
  return { top: dy, right: -dx, bottom: -dy, left: dx };
}

/** Takes an accessory's region out of the store when it unmounts. */
export function useAccessoryCleanup(
  store: GranularSafeAreaStore,
  accessory: AccessoryOptions | undefined
) {
  const owner = accessory?.owner;
  useLayoutEffect(() => {
    if (owner === undefined) return undefined;
    return () => {
      store.setAccessory(owner, null);
      store.setAccessoryNode(owner, null);
    };
  }, [store, owner]);
}

/**
 * One ref callback that fills the library's ref and the caller's. It returns a cleanup, so React calls that instead of
 * calling it with `null`, and a callback ref of the caller's that returns a cleanup of its own (React 19) gets that
 * cleanup called, not itself with `null`.
 */
export function useMergedRef(
  own: { current: HostInstance | null },
  forwarded: Ref<HostInstance> | undefined
) {
  return useCallback(
    (node: HostInstance | null) => {
      own.current = node;
      let cleanup: (() => void) | undefined;
      if (typeof forwarded === 'function') {
        const result = forwarded(node);
        if (typeof result === 'function') cleanup = result;
      } else if (forwarded) {
        forwarded.current = node;
      }
      return () => {
        own.current = null;
        if (cleanup) cleanup();
        else if (typeof forwarded === 'function') forwarded(null);
        else if (forwarded) forwarded.current = null;
      };
    },
    [own, forwarded]
  );
}
