import { createContext, useContext, useMemo } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { flattenStyle } from './style';

type Direction = 'ltr' | 'rtl' | undefined;
export const LayoutDirection = createContext<Direction>(undefined);

export function useDirection(
  style: StyleProp<ViewStyle>,
  fallback?: Direction
) {
  const parent = useContext(LayoutDirection);
  const local = flattenStyle(style).direction;
  return local === 'rtl' || local === 'ltr' ? local : (fallback ?? parent);
}

/** Resolve logical keys without forcing a direction onto the caller's host. */
export function directionalStyle(
  style: StyleProp<ViewStyle>,
  direction: Direction
): StyleProp<ViewStyle> {
  if (!direction) return style;
  const flat = flattenStyle(style);
  if (flat.direction === 'rtl' || flat.direction === 'ltr') return style;
  return { ...flat, direction };
}

export function useLayoutStyle(style: StyleProp<ViewStyle>) {
  const direction = useContext(LayoutDirection);
  return useMemo(() => directionalStyle(style, direction), [style, direction]);
}
