// Type-level tests for the Jest entry: it has every value the main, `/reanimated`, `/diagnostics` and `/testing`
// entries export, each usable wherever the real one is, so swapping it in with `jest.mock` type-checks the same.
// Checked by `tsc`; the runtime assertions only keep Jest happy. jestMock.test.tsx checks the names at runtime too.
import type * as Diagnostics from '../diagnostics';
import type * as Main from '../index';
import type * as JestEntry from '../jest';
import type * as Reanimated from '../reanimated';
import type * as Testing from '../testing';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
function assertType<T extends true>(_value?: T) {}

type Mock = typeof JestEntry;

/** The values `Real` exports that the mock doesn't. */
type Missing<Real> = Exclude<keyof Real, keyof Mock>;

/** The values the mock exports with a type that can't stand in for the real one's. */
type Incompatible<Real> = {
  [K in keyof Real & keyof Mock]: Mock[K] extends Real[K] ? never : K;
}[keyof Real & keyof Mock];

/** The types (not values) the mock re-exports under the same name, but different. */
type DifferentTypes =
  | (Equal<JestEntry.SafeAreaViewProps, Main.SafeAreaViewProps> extends true
      ? never
      : 'SafeAreaViewProps')
  | (Equal<JestEntry.SafeAreaScopeProps, Main.SafeAreaScopeProps> extends true
      ? never
      : 'SafeAreaScopeProps')
  | (Equal<
      JestEntry.SafeAreaDiagnosticReport,
      Diagnostics.SafeAreaDiagnosticReport
    > extends true
      ? never
      : 'SafeAreaDiagnosticReport')
  | (Equal<
      JestEntry.UseSafeAreaDiagnosticsOptions,
      Diagnostics.UseSafeAreaDiagnosticsOptions
    > extends true
      ? never
      : 'UseSafeAreaDiagnosticsOptions')
  | (Equal<
      JestEntry.GranularSafeAreaStore,
      Testing.GranularSafeAreaStore
    > extends true
      ? never
      : 'GranularSafeAreaStore')
  | (Equal<JestEntry.SystemBars, Main.SystemBars> extends true
      ? never
      : 'SystemBars');

describe('the Jest entry types', () => {
  it('preserves the full animated props contract, including shared value methods', () => {
    assertType<
      Equal<
        JestEntry.AnimatedSafeAreaViewProps,
        Reanimated.AnimatedSafeAreaViewProps
      >
    >();
  });

  it('has every value of the main entry, with a compatible type', () => {
    assertType<Equal<Missing<typeof Main>, never>>();
    assertType<Equal<Incompatible<typeof Main>, never>>();
  });

  it('has every value of /reanimated, /diagnostics and /testing, with a compatible type', () => {
    assertType<Equal<Missing<typeof Reanimated>, never>>();
    assertType<Equal<Incompatible<typeof Reanimated>, never>>();
    assertType<Equal<Missing<typeof Diagnostics>, never>>();
    assertType<Equal<Incompatible<typeof Diagnostics>, never>>();
    assertType<Equal<Missing<typeof Testing>, never>>();
    assertType<Equal<Incompatible<typeof Testing>, never>>();
  });

  it('re-exports the same types', () => {
    assertType<Equal<JestEntry.SafeAreaTracking, Main.SafeAreaTracking>>();
    assertType<
      Equal<JestEntry.SafeAreaScrollEdges, Main.SafeAreaScrollEdges>
    >();
    assertType<Equal<Testing.SafeAreaTracking, Main.SafeAreaTracking>>();
    assertType<Equal<Testing.SafeAreaScrollEdges, Main.SafeAreaScrollEdges>>();
    assertType<
      Equal<
        JestEntry.UseSystemHeaderItemsResult,
        Main.UseSystemHeaderItemsResult
      >
    >();
    assertType<Equal<DifferentTypes, never>>();
  });

  it('catches what the mock lacks or gets wrong', () => {
    // The checks above would fail for these, so they can't pass by accident.
    assertType<Equal<Missing<{ notInTheMock: 1 }>, 'notInTheMock'>>();
    assertType<
      Equal<Incompatible<{ fixtures: { onlyOnDevice: true } }>, 'fixtures'>
    >();
  });
});
