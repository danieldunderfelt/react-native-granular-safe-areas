import { EDGES, edgeModes, normalizeSpacing } from './geometry';
import type {
  Edge,
  EdgeMode,
  Edges,
  SafeAreaGranularMode,
  SafeAreaMode,
  SafeAreaRegionKind,
} from './types';

/** The options `SafeAreaDefaults` can set for the views inside it. */
export type SafeAreaDefaultsOptions = {
  edges?: Edges;
  mode?: SafeAreaMode;
  granular?: SafeAreaGranularMode;
  avoid?: readonly SafeAreaRegionKind[];
  spacing?: number;
};

const DEFAULT_KEYS = [
  'edges',
  'mode',
  'granular',
  'avoid',
  'spacing',
] as const satisfies readonly (keyof SafeAreaDefaultsOptions)[];

/** `defaults` on top of `parent`: nested `SafeAreaDefaults` add to the ones around them. */
export function mergeDefaults(
  parent: SafeAreaDefaultsOptions,
  defaults: SafeAreaDefaultsOptions
): SafeAreaDefaultsOptions {
  const merged: Record<string, unknown> = { ...parent };
  for (const name of DEFAULT_KEYS) {
    if (defaults[name] !== undefined) merged[name] = defaults[name];
  }
  return merged as SafeAreaDefaultsOptions;
}

/**
 * The props a view goes by: its own, then `defaults` for the ones it leaves out.
 *
 * With `spacing`, every additive edge becomes `'maximum'`, so the view gets the larger of its own padding (or margin)
 * and the overlap plus `spacing`: its content ends up `spacing` from the OS UI whether the view or its parent owns the
 * padding, and a view clear of everything keeps its own padding. Edge modes given explicitly as an object
 * (`{ right: 'additive' }`) are kept as they are.
 */
export function resolveSafeAreaProps<P extends SafeAreaDefaultsOptions>(
  props: P,
  defaults: SafeAreaDefaultsOptions
): P {
  const merged: Record<string, unknown> = { ...props };
  for (const name of DEFAULT_KEYS) {
    if (merged[name] === undefined && defaults[name] !== undefined) {
      merged[name] = defaults[name];
    }
  }
  const resolved = merged as P;
  const { spacing, edges } = resolved;
  // A spacing that counts as none (below 0, or not a finite number) leaves the edges as they are.
  if (normalizeSpacing(spacing) === 0) return resolved;
  if (edges !== undefined && !Array.isArray(edges)) return resolved;
  const modes: Record<Edge, EdgeMode> = { ...edgeModes(edges) };
  for (const edge of EDGES) {
    if (modes[edge] === 'additive') modes[edge] = 'maximum';
  }
  return { ...resolved, edges: modes };
}

/** Keep the three tracking policies distinct until the native or pure geometry boundary. */
export function trackingPolicy(granular: SafeAreaGranularMode | undefined) {
  return granular === 'dynamic' ? 'dynamic' : granular ? 'stationary' : 'bands';
}
