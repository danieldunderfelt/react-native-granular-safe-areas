// Diagnostics: draw the regions, check that granular safe areas work on a device, and report when they don't.
//
//   import { useSafeAreaDiagnostics } from 'react-native-granular-safe-areas/diagnostics';
import { getDiagnosticsJSON } from './nativeBridge';

export { SafeAreaDebugOverlay } from './SafeAreaDebugOverlay';
export {
  checkDiagnostics,
  type CheckDiagnosticsOptions,
  type DiagnosticCheck,
  type DiagnosticCheckStatus,
  type SafeAreaDiagnosticReport,
} from './diagnosticsCheck';
export {
  useSafeAreaDiagnostics,
  type UseSafeAreaDiagnosticsOptions,
  type UseSafeAreaDiagnosticsResult,
} from './diagnosticsHook';
export type { SafeAreaUnavailableReason } from './fallback';

/**
 * Everything the native side can see about the safe area, the status bar, reserved regions, vertical bars and the
 * UIKit views around them, for every window. Attach it to bug reports. Resolves to `null` on platforms without a
 * native implementation.
 */
export async function getDiagnostics(): Promise<Record<
  string,
  unknown
> | null> {
  const json = await getDiagnosticsJSON();
  return json ? (JSON.parse(json) as Record<string, unknown>) : null;
}
