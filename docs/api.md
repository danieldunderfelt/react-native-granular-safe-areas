# API reference

Everything the package exports, by entry point. The [README](../README.md) explains when to use what.

| Entry point | For |
| --- | --- |
| `react-native-granular-safe-areas` | Apps: components, hooks, and everything from react-native-safe-area-context |
| `react-native-granular-safe-areas/reanimated` | `AnimatedSafeAreaView`. Needs `react-native-reanimated` 4 and `react-native-worklets` |
| `react-native-granular-safe-areas/native-stack` | `useSystemHeaderItems` for React Navigation's native stack |
| `react-native-granular-safe-areas/expo-router` | `useSystemHeaderItems` for Expo Router's `Stack` |
| `react-native-granular-safe-areas/jest` | A stand-in for the main entry in Jest tests |
| `react-native-granular-safe-areas/testing` | The geometry, metrics and store behind the components, for tests and tools |

## Main entry

Everything from `react-native-safe-area-context` (`SafeAreaProvider`, `useSafeAreaInsets`, `useSafeAreaFrame`,
`initialWindowMetrics`, ...) is re-exported unchanged, except `SafeAreaView`, which is this library's.

### `SafeAreaView`

A drop-in for react-native-safe-area-context's `SafeAreaView`. Takes `ViewProps`, plus:

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `edges` | `Edges` | all four, additive | Edges the view may be pushed in from: a list, or `{ top: 'additive' \| 'maximum' \| 'off', ... }` |
| `mode` | `'padding' \| 'margin' \| 'offset' \| 'none'` | `'padding'` | How the insets are applied |
| `granular` | `boolean` | `false` | Avoid only the regions the view overlaps where it's laid out, not whole bands |
| `dynamic` | `boolean` | `false` | Follow the view as it moves, avoiding only what it overlaps right now. Implies `granular`. In a scroll view, requesting only edges on the scrolling axis (e.g. `edges={['left', 'right']}` in a horizontal carousel) keeps those edges |
| `avoidScrollingEdges` | `boolean` | `false` | Also avoid regions on edges a scroll view scrolls towards (e.g. a horizontal carousel avoiding the side column even with default `edges` or static measurement) |
| `avoid` | `readonly SafeAreaRegionKind[]` | all but `'fold'` | Region kinds to avoid. `[]` avoids nothing |
| `spacing` | `number` | `0` | Extra clearance around each region, in points |
| `gap` | `number` | | Keep the content this far from what it avoids, counting the view's own padding: each edge gets the larger of its own padding and the overlap plus `gap` |
| `underlying` | `boolean` | `false` | Also avoid app UI drawn beneath the view |
| `onInsetsChange` | `(insets: EdgeInsets) => void` | | Called with the view's insets, once measured and whenever they change |
| `ref` | `Ref<HostInstance>` | | The underlying host view |

| `mode` | What happens | Applied by |
| --- | --- | --- |
| `padding` | The children move in; the view's box and background stay | React Native layout |
| `margin` | The view's box moves in, and so does what's laid out next to it | React Native layout |
| `offset` | The whole view moves, with a transform on top of its own | Natively, in the same frame (iOS, Android) |
| `none` | Nothing; read the insets with `onInsetsChange`, `useSafeAreaViewInsets` or `useSafeAreaViewStyle` | |

### `SafeAreaAccessory`

Your own UI floating over the content, which other views avoid where it's drawn on top of them. Takes the props of
`SafeAreaView`, plus:

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `edge` | `Edge` | the nearest screen edge | The edge it belongs to: content beneath it moves away from that edge |

### `useSafeAreaStyle(options?): SafeAreaStyle`

`SafeAreaView` for a component whose root you don't control, such as a `Pressable`, or to compute a `ScrollView` /
`FlatList`'s `contentContainerStyle` in the same component. Render `probe` inside the container and put `style` after
its own style.

- `options: UseSafeAreaStyleOptions`: `edges`, `mode`, `granular`, `dynamic`, `avoidScrollingEdges`, `avoid`, `spacing`,
  `gap`, `underlying`, `onInsetsChange`, and `style`, the component's own style, which `additive` and `maximum` edges
  build on.
- Returns `{ style: ViewStyle | null; insets: EdgeInsets; probe: ReactElement }`. `probe` is an invisible view,
  absolutely positioned to fill the container, that measures it natively.

### `SafeAreaDefaults`

Default props for every `SafeAreaView`, `SafeAreaAccessory`, `AnimatedSafeAreaView` and `useSafeAreaStyle` inside it:
`edges`, `mode`, `granular`, `avoidScrollingEdges`, `avoid`, `spacing`, `gap`, `underlying`. A view's own props win, and
nested defaults add to the ones around them. It measures nothing.

### `useSafeAreaViewInsets(): EdgeInsets`

The insets of the nearest `SafeAreaView` around the component, for content that applies them itself. Zero outside a
`SafeAreaView`, and inside one in `offset` mode.

### `useSafeAreaViewStyle(style?, options?): ViewStyle | null`

Combines the nearest `SafeAreaView`'s insets with a child's own `style`, respecting the enclosing view's `gap`,
`'maximum'` / `'additive'` edge modes, shorthands (`paddingHorizontal`, `paddingStart`, `paddingEnd`) and RTL. Built for
a `ScrollView` or `FlatList`'s `contentContainerStyle` inside a `<SafeAreaView mode="none" ...>` without keeping insets
in state or writing manual `Math.max`.

- `style`: the content's own style (e.g. `styles.content`).
- `options: UseSafeAreaViewStyleOptions`: optional `edges` (override the enclosing view's edge modes) and `mode`
  (`'padding'` default, or `'margin'`).
- Returns the style override to place after `style` (`[styles.content, safeArea]`), or `null` when nothing changes.

### `useSafeAreaInsetsFor(placement?, options?): EdgeInsets`

The insets an element needs at a position you describe. Nothing is measured; the component re-renders only when these
insets change.

- `placement: GranularPlacement`: any of `top`, `right`, `bottom`, `left`, `width`, `height`, in the screen (or the
  provider). Missing values stretch to the edges; `{}` (the default) is the whole screen.
- `options: SafeAreaInsetsForOptions`: `edges`, `granular`, `avoidScrollingEdges`, `avoid`, `spacing`, and `scrollable`
  (`'vertical'` or `'horizontal'`, when the element is in a scroll view).

### `useSafeAreaRegions(): readonly SafeAreaRegion[]`

What the OS and the app draw over, on the screen (or the provider).

```ts
type SafeAreaRegion = {
  kind: SafeAreaRegionKind; // 'status' | 'cutout' | 'controls' | 'accessory' | 'fold' | 'inset'
  edge: Edge | null; // the edge it hugs; null for a floating one (a fold)
  side?: Edge; // for a corner region (iPad window controls), the other edge it hugs
  frame: Rect;
  owner?: number; // the view drawing app UI; absent for system UI, which covers everything
};
```

A region with a `side` sits in a corner. An element moves away from its `edge` unless that takes more than half of
its size along that axis, or `edge` isn't in its `edges`; then it moves away from `side`. A header level with an iPad
window's controls moves past them; a whole screen starts below them.

### `useSystemControls(): SystemControls | null`

The strip along one edge where the system puts its controls and yours may join, such as the iPhone Duo's vertical
bar, or `null`.

```ts
type SystemControls = {
  edge: Edge; // the edge the strip runs along
  hasBars: boolean; // true when the system places navigation/tab bar controls here (false in Duo open landscape)
  strip: Rect; // the whole strip: the inset band on that edge
  occupied: Rect[]; // the status cluster, the system's controls, the system back button, the end beyond where controls go
  free: Rect[]; // the stretches nothing occupies, from start to end
  itemSize: number; // the size of the system's own controls in the strip
  availableSlots: number; // how many `itemSize` buttons fit across `free` (assuming 8 pt inter-item spacing)
  center: number; // the line the system centers its controls on: an x for a vertical strip, a y for a horizontal one
  status: Rect | null; // the status/camera cluster across the strip's width, or null when there's none
  statusEdge: 'start' | 'end' | null; // which end of the strip `status` sits at ('start' = top, 'end' = bottom in closed Duo landscape-right)
  start: number; // where the system's controls start along the strip: a y for a vertical strip (top of the back button's slot), an x for a horizontal one
  cameras: Rect[]; // every active camera housing in the strip, top to bottom (check `statusEdge === 'start'` before aligning top-of-screen UI with `cameras[0]`)
  bottomBarInset: number | null; // iOS 27.1+: how far above the bottom edge UIKit floats a 48 pt bottom bar to align with the tab bar
};
```

### `useTabBarEdge(): Edge`

Where the system puts a tab bar here, whether or not the app has one: where UIKit actually laid out a visible tab bar
when present, the vertical bar's edge when UIKit uses the column for bars (the iPhone Duo closed, or Split View on the
inner display: `'left'` on the left half, `'right'` on the right half), `'top'` in an iPad window of regular width, and
`'bottom'` everywhere else (including the Duo open full-screen in landscape and portrait).

### `useTabBarFrame(): Rect | null`

The frame (`{ x, y, width, height }`) of the currently visible UIKit tab bar (`UITabBar` or floating tab platter), in
the nearest provider's coordinates, or `null` when no tab bar is visible (or outside iOS). Re-renders only when the tab
bar appears, disappears, moves, or resizes. Use it to position floating UI tightly above a bottom tab bar
(`height - frame.y`) without hardcoding portrait heights.

### `useBottomBarInset(): number | null`

iOS 27.1+: returns `edgeInsets(for: .bar(onEdge: .bottom, extent: 48)).bottom` — how far above the bottom edge UIKit
floats a 48 pt bottom bar so it aligns horizontally with the system tab bar — or `null` when unavailable. Use this to
keep a custom bottom composer or action bar level with UIKit's floating tab bar across devices and orientations.

### `useSharedTopBand(): SharedTopBand | null`

When the top safe-area band holds only a single corner status cluster (such as the iPhone Duo inner display in portrait,
or a folded Duo in horizontal-bar mode), returns `{ height: number; left: number; right: number }` describing where a
custom top bar can share that band alongside the status cluster. Returns `null` on regular iPhones, iPads, and
vertical-bar Duo modes.

### `useSafeAreaFold(): SafeAreaFold | null`

Returns the primary display fold or hinge dividing or bordering the nearest provider, or `null` on non-foldable or
un-split displays:

```ts
type SafeAreaFold = {
  frame: Rect; // fold/hinge rect clipped to provider bounds
  orientation: 'vertical' | 'horizontal'; // book hinge vs tabletop hinge
  active: boolean; // true when partially folded / book / tabletop posture
  placement: 'interior' | Edge; // 'interior' when dividing the window, or 'left' | 'right' | 'top' | 'bottom' (e.g. Split View)
};
```

### `ScrollEdgeBleed`

Wraps a screen's `ScrollView` / `FlatList` inside a column padded away from the iPhone Duo's vertical bar. On iOS 27.1+,
widens the nearest child `UIScrollView` under the vertical bar while shifting its React Native content back into the
safe area, so UIKit's scroll-edge blur and scroll indicator extend cleanly under the glass bar (matching Apple's system
apps). No-op on regular iPhones, iPads, Android, and Web.

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Turn vertical-bar scroll-edge bleeding on or off |

### `useSafeAreaDevice(): SafeAreaDeviceInfo`

Classifies the current device's form factor, posture, hardware/OS metadata, and whether granular safe areas are
currently active. Re-renders only when any of these fields change (e.g. folding/unfolding, resizing a window, or
falling back to band avoidance). Use `hasVerticalBar` (or `verticalBarEdge`) when sheets or overlays need to know
whether the system places bars in a vertical side column (e.g. closed iPhone Duo and inner-display Split View, where
`verticalBarEdge` is `'left'` on the left half and `'right'` on the right half; `false` in full-screen open landscape
where sheets sit at the bottom as usual).

```ts
type SafeAreaDeviceInfo = {
  type: 'phone' | 'tablet' | 'foldable' | 'desktop' | 'web' | 'unknown';
  posture: 'standard' | 'folded' | 'unfolded' | 'half-opened' | 'windowed';
  platform: 'ios' | 'android' | 'web' | 'unknown';
  hasVerticalBar: boolean;
  verticalBarEdge: 'left' | 'right' | null;
  systemColumnEdge: 'left' | 'right' | null; // physical edge of the vertical status/bar column (including Duo open landscape)
  hasFold: boolean;
  hasHinge: boolean; // true from UIHingeInteraction, fold divisions, or iOS vertical bar (even closed in horizontal-bar mode)
  isFoldActive: boolean;
  isSplitView: boolean; // true in a compact Split View pane bordering a fold division
  granularSupported: boolean;
  model: string | null; // e.g. 'iPhone19,4', 'Google Pixel 10'
  systemVersion: string | null; // e.g. '27.2' (iOS), '37' (Android API level)
  idiom: 'phone' | 'pad' | null;
  horizontalSizeClass: 'compact' | 'regular' | null;
};
```

### `useSafeAreaDiagnostics(options?): UseSafeAreaDiagnosticsResult`

Opt-in runtime check and external logging hook (e.g. for Datadog or Sentry). Verifies that the native module,
metrics observer, and visible system bar controls registered properly after mount, structural metrics changes, and app
foregrounding. When a check fails, it logs a warning in `__DEV__`, automatically switches the store to whole-band
avoidance (unless `fallbackToBands: false`), and calls `onIssue(report)`.

| Option | Type | Default | |
| --- | --- | --- | --- |
| `onIssue` | `(report: SafeAreaDiagnosticReport) => void` | | Called on failed checks (`report.ok === false`) for external logging or support telemetry |
| `onCheck` | `(report: SafeAreaDiagnosticReport) => void` | | Called after every check, passing or failing |
| `enabled` | `boolean` | `true` | Turn automatic checks on or off |
| `fallbackToBands` | `boolean` | `true` | Fall back to whole-band avoidance while failing, and restore granular regions on recovery |
| `delayMs` | `number` | `1500` | Settle delay after mount, structural metrics changes, or foregrounding |
| `checkOnForeground` | `boolean` | `true` | Re-check when `AppState` returns to `'active'` |
| `deduplicate` | `boolean` | `true` | Only invoke `onIssue` once per distinct failure signature while mounted |
| `includeDiagnostics` | `boolean` | `false` | Attach the full raw `getDiagnostics()` payload on `report.diagnostics` |

Returns `{ report: SafeAreaDiagnosticReport | null; fallbackActive: boolean; checkNow: () => Promise<SafeAreaDiagnosticReport> }`.

### `SystemBackButton`, `useSystemBackButton(options)`

A system back button where the platform has a place for one in its own controls (the iPhone Duo's vertical bar), in
place of your own.

| Option | Type | Default | |
| --- | --- | --- | --- |
| `onPress` | `() => unknown` | | Called when the system's button is pressed |
| `enabled` | `boolean` | `true` | Turn the system's button off |
| `icon` | `'back' \| 'close'` | `'back'` | A chevron, or a cross for modals |
| `accessibilityLabel` | `string` | `'Back'` / `'Close'` | |

`SystemBackButton` takes the options plus `children`, your own back button, shown where the system's isn't, and
`keepSpace` (`false`): keep your button laid out but invisible while the system shows its own, instead of unmounting it.

The most recent screen that is showing gets the button: in the window, not hidden or fully transparent through an
ancestor (`opacity: 0`, `display: 'none'`), and drawn inside the window and any clipping ancestors — including when slid
off screen with a transform (`translateY`) or animated on the UI thread.
`useSystemBackButton` returns `{ shown: boolean; button: ReactElement }`: render `button` anywhere in the screen, and
hide your own while `shown`.

### `GranularSafeAreaProvider`

Optional. Takes `ViewProps`, plus:

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `mock` | `GranularSafeAreaMetrics \| null` | | Recorded metrics to use instead of the platform's, such as one of `fixtures` |
| `granular` | `boolean` | `true` | `false` makes every region a whole band, for comparing |
| `active` | `boolean` | `true` | `false` pauses incoming native metric updates (keeping the last active metrics) for hidden tabs/screens, refreshing when set back to `true` |
| `debug` | `boolean` | `false` | Draw the regions over the app, labelled with their kinds |

Views and hooks inside measure relative to the provider.

### `GranularSafeAreaDebugOverlay`

Draws the regions, labelled with their kinds, and a caption with how many there are. `<GranularSafeAreaProvider debug>`
renders one; without a provider, render it last in the app's root view. Takes an optional `store`.

### Functions and values

| Export | |
| --- | --- |
| `refreshSafeAreas(): void` | Re-read the OS UI right away, e.g. after your own navigation |
| `getDiagnostics(): Promise<Record<string, unknown> \| null>` | Everything the native side can see, for bug reports. `null` where there's no native side |
| `checkDiagnostics(diagnostics, options?): DiagnosticsCheckResult` | Verify a diagnostics payload (or Probe dump) to confirm bands are refined, visible UIKit bar controls are covered, and the store matches the key window |
| `fixtures` | Recorded metrics: `iPhoneDuoOuterPortrait`, `iPhoneDuoOuterPortraitWithTabBar`, `iPhoneDuoOuterPortraitWithNativeHeader`, `iPhoneDuoOuterLandscape`, `iPhoneDuoOuterLandscapeCameraAtBottom`, `iPhoneDuoInnerLandscape`, `iPhoneDuoInnerSplitLeft`, `iPhoneDuoInnerSplitLeftWithTabBar`, `iPhoneDuoInnerSplitRight`, `iPhoneDuoInnerBookFold`, `iPhoneDuoInnerPortrait`, `iPhone18ProPortrait`, `iPadProFullScreen`, `iPadProWindow`, `pixel10Portrait`, `pixel10Landscape` |

### Types

`SafeAreaViewProps`, `SafeAreaAccessoryProps`, `SafeAreaDefaultsOptions`, `UseSafeAreaStyleOptions`,
`UseSafeAreaViewStyleOptions`, `SafeAreaStyle`, `ScrollEdgeBleedProps`,
`GranularSafeAreaDebugOverlayProps`, `SafeAreaInsetsForOptions`, `GranularInsetsOptions`,
`GranularSafeAreaMode`, `GranularPlacement`, `SafeAreaRegion`, `SafeAreaRegionKind`, `SystemControls`,
`SharedTopBand`, `SafeAreaFold`,
`SafeAreaDeviceInfo`, `SafeAreaDeviceType`, `SafeAreaDevicePosture`,
`SystemBackButtonProps`, `SystemBackButtonIcon`, `UseSystemBackButtonOptions`, `UseSystemBackButtonResult`,
`GranularSafeAreaProviderProps`, `GranularSafeAreaMetrics`, `FixtureName`, `ScrollAxes`,
`CheckDiagnosticsOptions`, `DiagnosticCheck`, `DiagnosticCheckStatus`, `DiagnosticsCheckResult`,
`SafeAreaDiagnosticReport`, `SafeAreaUnavailableReason`, `UseSafeAreaDiagnosticsOptions`,
`UseSafeAreaDiagnosticsResult`, and safe-area-context's `Edge`, `Edges`, `EdgeMode`, `EdgeRecord`, `EdgeInsets`, `Rect`.

## `/reanimated`

### `AnimatedSafeAreaView`

Takes the props of `SafeAreaView`, with Reanimated's animated styles, plus:

| Prop | Type | |
| --- | --- | --- |
| `transition` | `(toValue: number) => number` | A worklet returning the animation to each new inset: `(to) => { 'worklet'; return withSpring(to); }`. For `offset` and `padding`; `margin` changes without animating |
| `insets` | `SharedValue<EdgeInsets>` | A shared value the view writes its insets to on the UI thread. Use with `mode="none"` |

## `/native-stack` and `/expo-router`

### `useSystemHeaderItems(options?): { shown: boolean }`

Header buttons drawn by the system for a screen with a header of its own. Where UIKit puts bar controls in the side
column (the iPhone Duo closed), the screen gets a transparent, empty native header with the items, and UIKit draws its
back button and the items in the vertical bar; `shown` is `true`. Elsewhere (including the Duo open in landscape, where
the navigation bar sits at the top) it gets `fallback`, and so does the screen when the component that calls it unmounts
while the screen stays.

Only a native-stack screen turns the options into a header. Elsewhere (the root of a tab rendered through `<Slot />`,
a JS stack, a tab navigator's own screens) nothing draws them: render the screen in a native stack, or pass
`enabled: false`.

| Option | Type | Default | |
| --- | --- | --- | --- |
| `headerRightItems` | `NativeStackHeaderItem[]` | | As for `unstable_headerRightItems` |
| `headerLeftItems` | `NativeStackHeaderItem[]` | | As for `unstable_headerLeftItems` |
| `headerBackVisible` | `boolean` | `true` | Show UIKit's back button |
| `maxVerticalItems` | `number \| 'auto'` | | Maximum interactive items before collapsing excess items into an overflow `menu`. `'auto'` computes the stable column capacity from column height, status cluster, back button, and vertical tab bar |
| `overflowMenu` | `{ label?: string; icon?: unknown }` | `{ label: 'More', icon: { type: 'sfSymbol', name: 'ellipsis' } }` | Customizes the collapsed overflow menu button when `maxVerticalItems` triggers |
| `fallback` | `Partial<NativeStackNavigationOptions>` | `{ headerShown: false }` | Header options where the system has no place for its controls |
| `enabled` | `boolean` | `true` | `false` always uses `fallback` |
| `navigation` | `{ setOptions(options): void }` | the screen's | Where the options go |

`/native-stack` uses `useNavigation` and the types from `@react-navigation/native` and `@react-navigation/native-stack`;
`/expo-router` uses Expo Router's, which has its own copy of React Navigation. Both are optional peer dependencies.

## `/jest`

The main entry's exports for Jest. By default there's nothing to avoid, so `SafeAreaView` and `SafeAreaAccessory` render
plain `View`s with no insets. With `<GranularSafeAreaProvider mock={...}>` or `mockSafeAreaMetrics(metrics | null)`:

- `SafeAreaView`, `SafeAreaAccessory`, `SafeAreaDefaults`, `useSafeAreaStyle`, `useSafeAreaViewInsets` and
  `useSafeAreaViewStyle` apply the mocked metrics' band insets (`padding`, `margin`, `offset`, `mode="none"`, `gap` and
  `onInsetsChange`).
- The hooks compute what they would on that device (`useSafeAreaRegions`, `useSystemControls`, `useSafeAreaInsetsFor`,
  `useTabBarEdge`, `useTabBarFrame`, `useBottomBarInset`, `useSharedTopBand`, `useSafeAreaFold`, `useSafeAreaDevice`,
  `useSafeAreaDiagnostics`, `useSystemHeaderItems`, which leaves the screen's options alone and applies
  `maxVerticalItems` overflow collapsing). `ScrollEdgeBleed` renders as a plain `View`.
- `SystemBackButton` shows a pressable stand-in with the test ID `SystemBackButton` where the system would show its
  button, with props `icon` and `systemImage` (the SF Symbol the system draws).
- `getSystemHeaderItems()` tracks rendered screens synchronously, so it keeps working even after synchronous `act`
  calls.

`react-native-safe-area-context` comes through as is, so mock it too:

```ts
jest.mock('react-native-granular-safe-areas', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
// For useSystemHeaderItems, whichever entry you import it from:
jest.mock('react-native-granular-safe-areas/native-stack', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-granular-safe-areas/expo-router', () => require('react-native-granular-safe-areas/jest'));
```

| Export | |
| --- | --- |
| `mockSafeAreaMetrics(metrics \| null)` | Lay out everything outside a provider for these metrics |
| `getSystemHeaderItems()` | `{ headerRightItems, headerLeftItems, headerBackVisible } \| null`: what the system would show for the most recently mounted screen whose `useSystemHeaderItems` items are shown, with its latest handlers |

Types: `MockSystemHeaderItems`, `MockSystemHeaderItem`.

## `/testing`

| Export | |
| --- | --- |
| `parseMetrics(json)` | Metrics from the native side's JSON |
| `getDeviceInfo(metrics, options?)` | Classify device type, posture, hardware/OS metadata, and granular capability |
| `detectMetricsFallback(metrics)` | Check metrics for synchronous fallback conditions |
| `checkDiagnostics(diagnostics, options?)` | Verify that a diagnostics payload reports and refines safe areas as expected |
| `buildRegions(metrics, options?)` | Regions from metrics |
| `computeElementInsets(element, regions, options?)` | The insets an element needs to clear the regions |
| `safeAreaViewInsets(element, options)` | What a `SafeAreaView` computes: bands or regions, scroll views, what covers it, where it's seen |
| `getSystemControls(metrics, extra?)` | The system controls strip |
| `getTabBarEdge(metrics)` | Where the system puts a tab bar |
| `getTabBarFrame(metrics)` | The frame of the currently visible UIKit tab bar, or `null` |
| `getBottomBarInset(metrics)` | How far above the bottom edge UIKit floats a 48 pt bottom bar, or `null` |
| `getSharedTopBand(metrics)` | Shared top-band geometry for corner status clusters, or `null` |
| `getSafeAreaFold(metrics)` | Primary fold/hinge frame, orientation, active state, and placement, or `null` |
| `placementToRect(placement, { width, height })` | A `GranularPlacement` as a rect |
| `metricsFromInsets(width, height, insets, platform?)` | Metrics for a plain safe area |
| `metricsForSubrect(metrics, rect)` | Metrics relative to a part of the screen |
| `fixtures` | Recorded metrics |
| `useGranularSafeAreaMetrics()`, `useGranularSafeAreaStore()` | The metrics and the store the hooks read |

Types: `GranularSafeAreaMetrics`, `ReservedRegionFrame`, `SystemBarFrame`, `SafeAreaRegion`, `BuildRegionsOptions`,
`ElementInsetsOptions`, `SafeAreaViewInsetsOptions`, `GranularPlacement`, `SystemControls`, `GranularSafeAreaSnapshot`,
`GranularSafeAreaStore`, `SafeAreaDeviceInfo`, `SafeAreaDeviceType`, `SafeAreaDevicePosture`, `GetDeviceInfoOptions`,
`SafeAreaFallbackInfo`, `SafeAreaUnavailableReason`, `CheckDiagnosticsOptions`, `DiagnosticCheck`,
`DiagnosticCheckStatus`, `DiagnosticsCheckResult`.
