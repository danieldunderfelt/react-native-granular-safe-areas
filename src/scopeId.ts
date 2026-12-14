import { nextNativeId } from './owners';

/**
 * An id for a `SafeAreaScope`. Its native provider view registers under it, and every native view inside the scope is
 * given it with its regions, so the native side measures in the space JS took the regions from instead of guessing
 * which provider that is. Positive: 0 stands for no scope, the window the default store's metrics are reported in.
 */
export function createScopeId(): number {
  return nextNativeId();
}
