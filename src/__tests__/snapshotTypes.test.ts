// Checked by tsc. Runtime reference sharing is covered by store.test.ts and components.test.tsx.
import type * as Main from '../index';
import type * as Mock from '../jest';
import type * as Testing from '../testing';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Immutable<T> = { readonly [K in keyof T]: Immutable<T[K]> };
function assertType<T extends true>(_value?: T) {}

// Use the public overloads with inline selectors, including inference for a custom comparator.
export function useSelections(
  useDevice: typeof Main.useSafeAreaDevice,
  useBars: typeof Main.useSystemBars
) {
  const device = useDevice();
  const bars = useBars();
  const selected = useDevice(
    (source) => ({ posture: source.posture, fold: source.fold }),
    (a, b) => a.posture === b.posture && a.fold === b.fold
  );
  const free = useBars((source) => source.controls?.free);
  return { device, bars, selected, free };
}

describe('shared safe area data', () => {
  it('makes all nested fields and collections read-only in the public and mock stores', () => {
    type Snapshot = ReturnType<Testing.GranularSafeAreaStore['getSnapshot']>;
    type MockSnapshot = ReturnType<Mock.GranularSafeAreaStore['getSnapshot']>;
    assertType<Equal<Snapshot, Immutable<Snapshot>>>();
    assertType<Equal<Snapshot, Testing.GranularSafeAreaSnapshot>>();
    assertType<Equal<MockSnapshot, Snapshot>>();
    assertType<
      Equal<ReturnType<typeof Main.useSafeAreaRegions>, Snapshot['regions']>
    >();
    assertType<
      Equal<
        ReturnType<typeof Testing.useGranularSafeAreaMetrics>,
        Snapshot['metrics']
      >
    >();
    assertType<
      Equal<ReturnType<typeof Mock.useSafeAreaRegions>, Snapshot['regions']>
    >();
    assertType<
      Equal<
        ReturnType<typeof Mock.useGranularSafeAreaMetrics>,
        Snapshot['metrics']
      >
    >();
  });

  it('preserves selector inference and lets callers own the objects they construct', () => {
    type Output = ReturnType<typeof useSelections>;
    type Snapshot = Testing.GranularSafeAreaSnapshot;
    type DeviceSelector = Parameters<typeof Main.useSafeAreaDevice>[0];
    type BarsSelector = Parameters<typeof Main.useSystemBars>[0];
    assertType<Equal<Parameters<DeviceSelector>[0], Snapshot['device']>>();
    assertType<Equal<Parameters<BarsSelector>[0], Snapshot['systemBars']>>();
    assertType<Equal<Output['device'], Snapshot['device']>>();
    assertType<Equal<Output['bars'], Snapshot['systemBars']>>();
    assertType<
      Equal<
        Output['selected'],
        { posture: Main.SafeAreaDevicePosture; fold: Main.SafeAreaFold | null }
      >
    >();
    assertType<
      Equal<Output['free'], readonly Readonly<Main.Rect>[] | undefined>
    >();
    assertType<
      Equal<
        ReturnType<typeof Testing.getSystemControls>,
        Main.SystemControls | null
      >
    >();
    assertType<
      Equal<typeof Mock.useSafeAreaDevice, typeof Main.useSafeAreaDevice>
    >();
    assertType<Equal<typeof Mock.useSystemBars, typeof Main.useSystemBars>>();
  });
});
