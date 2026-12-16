# API reference

Everything the package exports, by entry point. The [README](../README.md) explains when to use what.

| Entry point | For |
| --- | --- |
| `react-native-granular-safe-areas` | Apps: components, hooks, and drop-in re-exports from `react-native-safe-area-context` |
| `react-native-granular-safe-areas/reanimated` | `AnimatedSafeAreaView`. Needs `react-native-reanimated` 4.1+ and `react-native-worklets` 0.5+ |
| `react-native-granular-safe-areas/diagnostics` | Runtime checks, native diagnostics, and `SafeAreaDebugOverlay` |
| `react-native-granular-safe-areas/jest` | A stand-in for `.`, `/reanimated`, `/diagnostics`, and `/testing` in Jest tests. Also ships as CommonJS |
| `react-native-granular-safe-areas/testing` | The geometry, metrics, fixtures, and store behind the components, for tests, previews, and tools |

## Main entry

See the [migration guide for 0.8.1 callers](../README.md#upgrading-from-081) for the previous option names.

### Drop-ins from `react-native-safe-area-context`

Re-exported unchanged so one import covers everyday safe-area needs (`SafeAreaView` below is this library's granular
drop-in):

- Values: `SafeAreaProvider`, `useSafeAreaInsets`, `useSafeAreaFrame`, `initialWindowMetrics`
- Types: `Edge`, `Edges`, `EdgeMode`, `EdgeRecord`, `EdgeInsets`, `Rect`, `Metrics`, `SafeAreaProviderProps`

### `SafeAreaView`

A granular drop-in for `react-native-safe-area-context`'s `SafeAreaView`. Takes `Omit<ViewProps, 'children'>`, plus:

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `edges` | `Edges` | all four, additive | Edges the view may be pushed in from: a list, or `{ top: 'additive' \| 'maximum' \| 'off', ... }` |
| `mode` | `'padding' \| 'margin' \| 'offset' \| 'none'` | `'padding'` | How the insets are applied |
| `tracking` | `SafeAreaTracking` | `'bands'` | `'bands'` avoids whole bands. `'regions'` uses the overlapping regions at layout, falling back to bands in scroll views. `'dynamic'` follows movement and checks current overlap |
| `spacing` | `number` | `0` | Minimum clearance (in points) from what the view avoids. With `edges` omitted or a list, each edge gets the larger of its own padding/margin and the overlap plus `spacing` (`'maximum'`); explicit object edge modes (such as `{ right: 'additive' }`) are kept as given. A negative or non-finite value counts as `0`, and leaves the edges as they are |
| `accessory` | `boolean \| Edge` | `false` | Marks the view as floating app UI that other views avoid where it's drawn on top of them (sheets/modals above it ignore it). `true` attaches to the nearest screen edge; pass an `Edge` to choose one |
| `avoid` | `readonly SafeAreaRegionKind[]` | all but `'fold'` | Region kinds to avoid. A whole `inset` band is avoided when this includes any of its `kinds` (only `'inset'` when it has none). `[]` avoids nothing |
| `scrollEdges` | `SafeAreaScrollEdges` | `'auto'` | How the view treats edges on a scrolling axis. Choose `'auto'`, `'avoid'` or `'ignore'` |
| `avoidUnderlying` | `boolean` | `false` | Also avoid app UI drawn beneath the view (e.g. a transparent toast above a tab bar) |
| `onInsetsChange` | `(insets: EdgeInsets) => void` | | Called with the view's insets, once measured and whenever they change |
| `children` | `ReactNode \| ((context: SafeAreaRenderContext) => ReactNode)` | | Plain children, or a function receiving `{ insets, style }` for content that applies insets itself |
| `ref` | `Ref<HostInstance>` | | The underlying host view |

| `mode` | What happens | Applied by |
| --- | --- | --- |
| `padding` | The children move in; the view's box and background stay. A view sized by its content that grows by exactly its padding keeps that padding rather than chasing it, and warns in development | React Native layout |
| `margin` | The view's box moves in, and so does what's laid out next to it | React Native layout |
| `offset` | The whole view moves, with a transform on top of its own | Natively, in the same frame (iOS, Android) |
| `none` | Nothing; read the insets with `onInsetsChange`, `useParentSafeArea`, or function `children` | |

#### How options combine

| Input | Result |
| --- | --- |
| A prop on the view | Overrides the nearest default for that prop |
| Positive finite `spacing`, with omitted or listed edges | The enabled edges use `maximum` |
| Explicit object edge modes | Keep those modes at any spacing. Omitted edges are off |
| `margin` with an existing 16 pt margin against an 84 pt inset | `additive` measures outside the original margin and gives 100 pt total. `maximum` adds the residual 68 pt and gives 84 pt total |
| `scrollEdges="avoid"` | Keeps requested edges on the scrolling axis |
| `scrollEdges="auto"` or omitted | Leaves those edges to the scroll view, except when a dynamic view requests only edges on that axis |
| `scrollEdges="ignore"` | Always leaves edges on that scrolling axis to the scroll view. Other axes remain eligible |
| Two accessories request `avoidUnderlying` | The upper one takes precedence to prevent a feedback loop |
| Unknown bar occupancy | The column stays reserved and has no placement suggestions until its contents are known |

The scroll policy applies independently to each scrolling axis. `edges` sets the eligible edges first.
For a vertical list, `scrollEdges="avoid"` can give a static row both top and bottom insets because the
row is measured across the scrolling extent. With `tracking="dynamic"` only its current overlap counts.

Native dynamic views track ancestor transforms and exclude their own transform. Web tracking uses layout and
scroll events. The initial JS measurement and the web estimate draw order from the tree, which can differ from
visual stacking. Offsets preserve the size of the box and may leave an overlap if no clear position is feasible.

```ts
type SafeAreaRenderContext = {
  insets: EdgeInsets; // zero until measured, in 'offset' mode, and where nothing needs avoiding
  style: (
    baseStyle?: StyleProp<ViewStyle>,
    options?: ParentSafeAreaStyleOptions
  ) => ViewStyle | null; // null in 'padding' and 'margin' modes, where the view applied the insets itself
};
```

### `useSafeAreaStyle(options?): SafeAreaStyle`

`SafeAreaView` for a component whose root you don't control, such as a `Pressable`, or to compute a `ScrollView` /
`FlatList`'s `contentContainerStyle` in the same component. Render `probe` inside the container and put `style` after
its own style.

- `options: UseSafeAreaStyleOptions`: `edges`, `mode`, `tracking`, `scrollEdges`, `avoid`, `spacing`,
  `avoidUnderlying`, `onInsetsChange`, and `style` (the component's own style, which `additive` and `maximum` edges
  build on, and `offset` builds its transform on).
- Returns `SafeAreaStyle`: `{ style: ViewStyle | null; insets: EdgeInsets; probe: ReactElement }`. `probe` is an
  invisible view, absolutely positioned to fill the container, that measures it natively.

### `useParentSafeArea(style?, options?): ParentSafeArea`

Reads the nearest enclosing `SafeAreaView`'s insets and combines them with a child's own `style`, respecting the
enclosing view's `spacing`, `'maximum'` / `'additive'` edge modes, shorthands (`paddingHorizontal`, `paddingStart`,
`paddingEnd`), and RTL. Built for a `ScrollView` or `FlatList`'s `contentContainerStyle` inside a
`<SafeAreaView mode="none" ...>`.

- `style?: StyleProp<ViewStyle>`: the content's own style (e.g. `styles.content`).
- `options?: ParentSafeAreaStyleOptions`: optional `edges` (override the enclosing view's edge modes) and `mode`
  (`'padding'` default, or `'margin'`).
- Returns `ParentSafeArea`: `{ insets: EdgeInsets; style: ViewStyle | null }`. Only a view in `mode="none"` gives a
  `style`. Inside one in `padding` or `margin` mode, which applied its insets itself, `insets` says what it applied and
  `style` is `null`, so a component that pads itself with them doesn't pad twice. Outside a `SafeAreaView`, and inside
  one in `offset` mode, `insets` is zero and `style` is `null`.

### `SafeAreaDefaults`

Default props for every `SafeAreaView`, `AnimatedSafeAreaView`, and `useSafeAreaStyle` inside it: `edges`, `mode`,
`tracking`, `scrollEdges`, `avoid`, `spacing` (`SafeAreaDefaultsOptions`). A view's own props win, and nested defaults merge on top of
outer ones. It measures nothing and isn't a provider.

### `SafeAreaScope`

Optional. Measures where the OS draws over this view and shares it with the views and hooks inside, instead of the
window's. Never needed at the app root or in native modals. Takes `ViewProps`, plus:

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `mock` | `GranularSafeAreaMetrics \| null` | | Recorded metrics to use instead of the platform's (see `fixtures` in `/testing`). Also updates `react-native-safe-area-context`'s `useSafeAreaInsets()` and `useSafeAreaFrame()` inside the scope to match the mock |
| `refine` | `boolean` | `true` | `false` keeps every inset band whole, so every view inside behaves like a regular safe area (for comparing) |
| `active` | `boolean` | `true` | `false` pauses incoming native metric updates (keeping the last active metrics) for hidden screens or background tabs. The native monitor stops while paused or mocked, then refreshes on resume |
| `debug` | `boolean` | `false` | Draw `SafeAreaDebugOverlay` over the scope |
| `defaults` | `SafeAreaDefaultsOptions` | | `SafeAreaDefaults` for every view inside the scope |

Views and hooks inside it in React measure relative to the scope, even where a portal or a modal presented from inside
it takes them. Views outside it, including other views in the same window, keep using the window. Where the scope's
view can't be found (unmounted, or in another window on iOS), views keep their last insets; on iOS, while a full-screen
modal has taken the scope's view out of the window, they measure from where it last was.

### `useSafeAreaInsetsFor(placement?, options?): EdgeInsets`

The insets at a position in the window or scope. The component re-renders only when these insets change.
There is no host for clipping or draw-order checks, so all published accessories count.

- `placement: GranularPlacement`: any of `top`, `right`, `bottom`, `left`, `width`, `height`, in the screen (or scope).
  Missing values stretch to the edges; `{}` (the default) is the whole screen.
- `options: SafeAreaInsetsForOptions`: `edges`, `tracking`, `scrollEdges`, `avoid`,
  `spacing`, and `scrollable?: 'vertical' | 'horizontal'` (when the element is in a scroll view).

Pass these options directly. `SafeAreaDefaults` applies to views and style probes. For `tracking: 'dynamic'`
supply the current placement on every update. The hook calculates overlap at that position without installing a
scroll listener. For the other tracking modes, a supplied `scrollable` axis uses the full scrolling extent.

### Shared snapshot types

TypeScript exposes regions, metrics, device info, bars and the testing store snapshot as read-only, including
nested geometry and collections. Copy the data you need to change. Selectors retain the inferred type of any
new object you construct. The library shares references and does not freeze caller-owned objects.

### `useSafeAreaRegions(): readonly SafeAreaRegion[]`

What the OS and the app draw over, on the screen (or scope).

```ts
type SafeAreaRegion = Readonly<{
  kind: SafeAreaRegionKind; // 'inset' | 'status' | 'cutout' | 'controls' | 'accessory' | 'fold'
  edge: Edge | null; // the edge it hugs; null for a floating one (a fold)
  side?: Edge; // for a corner region (iPad window controls, Duo corner status cluster), the other edge it hugs
  frame: Readonly<Rect>; // cameras and folds are clipped to the scope
  orientation?: 'vertical' | 'horizontal'; // for a fold: which way the whole fold runs, not just the part in the scope
  kinds?: readonly SafeAreaRegionKind[]; // for an `inset` band: what's known to be in it, which `avoid` matches; absent, only 'inset'
  owner?: number; // the view drawing app UI; absent for system UI, which covers everything
}>;
```

A `fold` region exists only while the fold divides the app (on the iPhone Duo, while the hinge is partly open), as
`useSafeAreaDevice()`'s `fold.active` and `'half-opened'` posture say. Where the platform breaks a band down, the
display's rounded corners at its ends are `cutout` regions, as far as UIKit keeps its bars from them: at the ends of the
Duo's column, and at the far end of the Duo inner display's top band in portrait (16 pt). A band the library adds for
UIKit's bars in a column without a safe-area inset (the Duo inner display in left Split View) has `kinds: ['controls']`.

A region with a `side` sits in a corner. An element moves away from its `edge` when its own padding or position already
clears the region there or moving away from `edge` takes at most half of its size along that axis; otherwise (or when
`edge` isn't in its `edges`) it moves away from `side`. A header level with an iPad window's controls or the Duo's
corner status cluster moves past them; a whole screen or a view padded below the band keeps its full width.

### `useSafeAreaDevice(selector?, isEqual?)`

Classifies the current device's form factor, posture, fold, vertical bar edge, hardware/OS metadata, and whether
granular safe areas are currently active. Re-renders only when the returned value changes.

- `useSafeAreaDevice(): SafeAreaDeviceInfo`
- `useSafeAreaDevice<T>(selector: (device: SafeAreaDeviceInfo) => T, isEqual?: (a: T, b: T) => boolean): T`

When a `selector` is passed, results are compared shallowly by default (`Object.is`, plain objects, and arrays), so
inline selectors returning a new object don't cause extra re-renders.

```ts
type SafeAreaDeviceInfo = Readonly<{
  type: 'phone' | 'tablet' | 'foldable' | 'desktop' | 'web' | 'unknown';
  posture: 'standard' | 'folded' | 'unfolded' | 'half-opened' | 'windowed';
  platform: 'ios' | 'android' | 'web' | 'unknown';
  granularSupported: boolean;
  verticalBarEdge: 'left' | 'right' | null; // side for vertical controls on the Duo when closed or open in landscape, including Split View. Null for horizontal bars
  fold: SafeAreaFold | null; // primary fold or hinge dividing or bordering the scope, Android's seamless (zero-width) ones too
  isSplitView: boolean; // true in a Split View pane: a window cut at the hinge, not a scope that only borders or reaches it
  model: string | null; // e.g. 'iPhone19,4', 'Google Pixel 10'
  systemVersion: string | null; // e.g. '27.2' (iOS), '37' (Android API level)
}>;

type SafeAreaFold = Readonly<{
  frame: Readonly<Rect>; // fold/hinge rect clipped to scope bounds
  orientation: 'vertical' | 'horizontal'; // book hinge vs tabletop hinge
  active: boolean; // agrees with posture === 'half-opened': a closed hinge never is, a partly open one always is
  placement: 'interior' | Edge; // 'interior' when crossing the window, or 'left' | 'right' | 'top' | 'bottom' (e.g. Split View)
}>;
```

### `useSystemBars(selector?, isEqual?)`

The system chrome around the app, in the nearest scope's (or window's) coordinates. Re-renders only when the returned
value changes.

- `useSystemBars(): SystemBars`
- `useSystemBars<T>(selector: (bars: SystemBars) => T, isEqual?: (a: T, b: T) => boolean): T`

When a `selector` is passed, results are compared shallowly by default; each nested part keeps its reference while
unchanged.

```ts
type SystemBars = Readonly<{
  tabBar: SystemTabBar;
  bottomBarInset: number | null; // iOS 27.1+: how far above the bottom edge UIKit floats a 48 pt bottom bar to align with the system tab bar
  sharedTopBand: SharedTopBand | null; // where a custom top bar can share the top band alongside a single corner status cluster (Duo inner portrait, closed horizontal-bar mode)
  controls: SystemControls | null; // the strip where the system puts its controls (Duo vertical bar, Android caption bar)
}>;

type SystemTabBar = Readonly<{
  edge: Edge; // visible tab bar edge, or the Duo's vertical bar edge when closed or open in landscape, 'top' on regular-width iPad, 'bottom' elsewhere
  frame: Readonly<Rect> | null; // frame of the visible UIKit tab bar in scope coordinates, or null when none is visible. Only from the metrics' tabBarFrame
  bottom: number | null; // where edge is 'left' or 'right': the y the tab bar's bottom edge sits on in scope coordinates, shown or hidden. null for top and bottom tab bars and before iOS 27.1
}>;
```

`tabBar.bottom` is the same on a tab screen and on a pushed screen that hides the tabs. Push and pop transitions
don't move it, including the moment during a swipe back when the incoming tabs are laid out along the bottom
(`tabBarInTransition`). While the tab bar shows, it equals `frame.y + frame.height`. UIKit doesn't report the line:
the tab bar sits `bottomBarInset` above the bottom edge, or above the camera when the camera is at the bottom of the
column (the closed iPhone Duo in landscape-right). This was checked on the Duo simulator in every layout with a side
column. Without `bottomBarInset` in the metrics it's `null`. `checkDiagnostics` warns (`tab-bar-bottom`) when a
visible tab bar in the column ends anywhere else.

```ts
type SharedTopBand = Readonly<{
  height: number; // height of the top safe-area band
  left: number; // horizontal inset to leave clear on the left
  right: number; // horizontal inset to leave clear on the right
  center: number; // vertical center line (y in scope coordinates) UIKit aligns top-bar controls and status items on
}>;

type SystemControls = Readonly<{
  edge: Edge; // the edge the strip runs along
  strip: Readonly<Rect>; // the whole strip: the inset band on that edge
  occupied: readonly Readonly<Rect>[]; // the status cluster, the system's controls, the system back button, and the end beyond where controls go; ones that overlap are merged, ones that only touch kept apart
  free: readonly Readonly<Rect>[]; // stretches nothing occupies, from start to end
  itemSize: number; // the size of the system's own controls in the strip
  availableSlots: number; // how many `itemSize` buttons fit across `free` (assuming 8 pt inter-item spacing)
  center: number; // the line the system centers its controls on: an x for a vertical strip, a y for a horizontal one
  status: Readonly<Rect> | null; // the status/camera cluster across the strip's width, or null when there's none
  statusEdge: 'start' | 'end' | null; // which end of the strip `status` sits at ('start' = top, 'end' = bottom in closed Duo landscape-right)
  start: number; // where the system's controls start along the strip (top of the back button's slot on the Duo; on Android, where its first window button starts)
  cameras: readonly Readonly<Rect>[]; // active camera housings in the strip, top to bottom (check `statusEdge === 'start'` before aligning top-of-screen UI with `cameras[0]`)
  hasBars: boolean; // true when the strip takes controls, even when the bars are hidden
}>;
```

### `ScrollEdgeBleed`

Wraps a screen's `ScrollView` / `FlatList` inside a column padded away from the iPhone Duo's vertical bar. On iOS 27.1+,
widens the nearest child `UIScrollView` under the vertical bar while shifting its React Native content back into the
safe area, so UIKit's scroll-edge blur and scroll indicator extend cleanly under the glass bar (matching Apple's system
apps). No-op on regular iPhones, iPads, Android, and Web. Takes `ViewProps`, plus:

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Turn vertical-bar scroll-edge bleeding on or off |

### `SystemBackButton`

A system back button in the iPhone Duo's vertical bar, in place of your own. On the full-screen inner display in
landscape the button stays under the status cluster on the right, including on screens that hide the tabs.
During a swipe back, `useSystemBars()` reports the incoming tabs wherever UIKit draws them. The outgoing
screen keeps its existing back button and header layout until the gesture ends.

| Prop | Type | Default | |
| --- | --- | --- | --- |
| `onPress` | `() => unknown` | | Called when the system's button is pressed |
| `enabled` | `boolean` | `true` | Turn the system's button off |
| `icon` | `'back' \| 'close'` | `'back'` | A chevron, or a cross for modals |
| `accessibilityLabel` | `string` | Child button label, then Back or Close | An explicit label wins. iOS uses the app’s localized Back or Close string when available |
| `children` | `ReactNode \| ((shown: boolean) => ReactNode)` | | Your own back button (hidden while the system shows its own), or a function called with `shown` and always rendered (`keepSpace` does not apply to function children) |
| `keepSpace` | `boolean` | `false` | Keep your button laid out (invisible, untouchable, hidden from screen readers) while the system shows its own, instead of unmounting it |

The most recent screen that is showing gets the button: in the window, not hidden or fully transparent through an
ancestor (`opacity: 0`, `display: 'none'`), and drawn inside the window and any clipping ancestors — including when slid
off screen with a transform (`translateY`) or animated on the UI thread.

### `useSystemHeaderItems(navigation, options?): UseSystemHeaderItemsResult`

Give otherwise identical actions stable identifiers when your navigator supports them. If an open menu
outlives a reorder and an action is ambiguous or has been removed, its old handler ignores the press.
When using automatic overflow, provide another route to essential actions if the column has no slots.

Header buttons drawn by the system for a native-stack screen (React Navigation or Expo Router) with a header of its own
(`headerShown: false`). Pass the screen's `navigation` from `useNavigation()` (from `@react-navigation/native` or
`expo-router`) or screen props; a typed `NativeStackNavigationProp` automatically types the items and `fallback`, while
an untyped navigation object accepts `SystemHeaderItem` and `Record<string, unknown>`.

Where UIKit uses a side column, the screen gets a transparent, empty native header and `shown` is `true`.
UIKit draws its back button and your items in the vertical bar. On the Duo this includes the outer display,
the right column in full-screen inner landscape and the outer edge of either Split View pane. Elsewhere,
including the Duo open in portrait, the screen gets `fallback`. It also gets `fallback` if the component that
calls the hook unmounts while the screen stays.

Where the screen has never had the system's header, `fallback` is set as given, on top of the screen's own options, and
no other key is touched. When it switches from the system's header to `fallback` (or the component unmounts while the
system's header shows), each option the system's header set that `fallback` leaves out goes back to native-stack's
default, and `headerShown` to `false`. React Navigation can't bring back a screen's own value once `setOptions` set it,
so header options that matter there belong in `fallback`. A custom item (`type: 'custom'`) sets the header again when
its element's props change, not its handlers or `ref`.

Only a native-stack screen turns the options into a header. Elsewhere (the root of a tab rendered through `<Slot />`, a
JS stack, a tab navigator's own screens) nothing draws them: render the screen in a native stack, or pass
`enabled: false`.

| Option | Type | Default | |
| --- | --- | --- | --- |
| `headerRightItems` | `readonly Item[]` | | As for `unstable_headerRightItems` |
| `headerLeftItems` | `readonly Item[]` | | As for `unstable_headerLeftItems` |
| `headerBackVisible` | `boolean` | `true` | Show UIKit's back button |
| `maxVerticalItems` | `number \| 'auto'` | | Maximum interactive items before collapsing excess items into an overflow `menu`. `'auto'` computes the stable column capacity from column height, status cluster, back button, and vertical tab bar; where the column has no room left, it leaves out the items that can go into a menu rather than add an overflow button over the tab bar (a number keeps the overflow button). Items that can't go into a menu (custom elements, a `menu` item without its `menu`) always stay |
| `overflowMenu` | `OverflowMenuOptions` | `{ label: 'More', icon: { type: 'sfSymbol', name: 'ellipsis' } }` | Customizes the collapsed overflow menu button when `maxVerticalItems` triggers |
| `fallback` | `Partial<Options>` | `{ headerShown: false }` | Header options where the system has no place for its controls, set as given on top of the screen's own |
| `enabled` | `boolean` | `true` | `false` selects `fallback`. A blurred route can hold a disabled native header until focus returns |

Returns `UseSystemHeaderItemsResult<Item>`. A typed navigator supplies the item type. The default is `SystemHeaderItem`.

```ts
type UseSystemHeaderItemsResult<Item = SystemHeaderItem> = {
  readonly shown: boolean;
  readonly omittedLeftItems: readonly Item[];
  readonly omittedRightItems: readonly Item[];
};
```

`shown` indicates that the native header is active. When `maxVerticalItems: 'auto'` leaves a side without
room for an overflow button, its omitted list contains the original buttons and menus in input order.
Spacing, custom elements and actions reachable through the overflow menu are excluded. Both lists are empty
for a fallback, a disabled header, a numeric limit or an uncapped header. The Jest hook follows the same rules.

### Functions

| Export | |
| --- | --- |
| `refreshSafeAreas(): void` | Re-read the OS UI right away, e.g. after your own navigation |

### Types

```ts
type SafeAreaTracking = 'bands' | 'regions' | 'dynamic';
type SafeAreaScrollEdges = 'auto' | 'avoid' | 'ignore';
```

`GranularInsetsOptions` groups `tracking`, `scrollEdges`, `avoid` and `spacing`. All four are optional.

`SafeAreaViewProps`, `SafeAreaRenderContext`, `SafeAreaDefaultsOptions`, `SafeAreaStyle`, `UseSafeAreaStyleOptions`,
`ParentSafeArea`, `ParentSafeAreaStyleOptions`, `SafeAreaScopeProps`, `SafeAreaInsetsForOptions`,
`GranularInsetsOptions`, `SafeAreaMode`, `SafeAreaTracking`, `SafeAreaScrollEdges`, `GranularPlacement`, `SafeAreaRegion`,
`SafeAreaRegionKind`, `ScrollAxes`, `GranularSafeAreaMetrics` (the native side reports `tabBarFrame` as `null`
without a tab bar and always on Android. Metrics without it have no tab bar. iOS reports frames and insets to
0.01 pt and sets `tabBarInTransition` to `true` for temporary bottom tabs during a swipe back in a vertical layout),
`AndroidInsetSources` (`bars`, `caption`, `cutout`, `waterfall`, the part of the cutout that's a curved display edge,
in which a band stays whole; zeros before API 30 and from older native sides), `ReservedRegionFrame`,
`SystemBarFrame`, `SafeAreaDeviceInfo`, `SafeAreaDeviceType`, `SafeAreaDevicePosture`, `SafeAreaFold`, `SystemBars`,
`SystemTabBar`, `SharedTopBand`, `SystemControls`, `ScrollEdgeBleedProps`, `SystemBackButtonProps`,
`SystemBackButtonIcon`, `HeaderNavigation`, `HeaderItemOf`, `NavigationOptionsOf`, `OverflowMenuOptions`,
`SystemHeaderItem`, `UseSystemHeaderItemsOptions`, `UseSystemHeaderItemsResult`, and `react-native-safe-area-context`'s
`Edge`, `Edges`, `EdgeMode`, `EdgeRecord`, `EdgeInsets`, `Rect`, `Metrics`, `SafeAreaProviderProps`.

## `/reanimated`

### `AnimatedSafeAreaView`

A `SafeAreaView` whose insets Reanimated applies on the UI thread. Takes every prop of `SafeAreaView` (`tracking`,
`scrollEdges`, `accessory`, `spacing`, `avoidUnderlying`, function `children`, etc.), plus:

| Prop | Type | |
| --- | --- | --- |
| `transition` | `(toValue: number) => number` | A worklet returning the animation to each new inset: `(to) => { 'worklet'; return withSpring(to); }`. Applies to `offset` and `padding`; `margin` changes without animating |
| `insets` | `SharedValue<EdgeInsets>` | A shared value the view writes its insets to on the UI thread. Use with `mode="none"` |

In `padding` mode, a padding of its own that isn't a number (a percentage) stays while its inset is 0, and is replaced,
with a development warning, once the inset isn't.

Types: `AnimatedSafeAreaViewProps`.

## `/diagnostics`

### `useSafeAreaDiagnostics(options?): UseSafeAreaDiagnosticsResult`

Opt-in runtime check and external logging hook (e.g. for Datadog or Sentry). Verifies that the native module, metrics
observer, and visible system bar controls registered properly after mount, structural metrics changes, and app
foregrounding. When a check fails, it logs a warning in `__DEV__`, automatically switches every view in the window to
whole-band avoidance (unless `fallbackToBands: false`): outside any scope and in every `SafeAreaScope` except mocked
ones, including scopes that mount while it fails. Then it calls `onIssue(report)`. While falling back it checks again whenever
the store's metrics change, and up to 5 more times at doubling intervals (capped at 30 s), restoring granular regions
when a check passes. A check that fails only because the store hasn't caught up with the window yet (`metrics-sync`)
is repeated twice, a second apart, before it falls back. Several hooks on one store don't undo each other: the store
falls back while any of them fails, and a fallback something else forced is left alone. A callback that throws is
logged with `console.error` and doesn't stop the check.

| Option | Type | Default | |
| --- | --- | --- | --- |
| `onIssue` | `(report: SafeAreaDiagnosticReport) => void` | | Called on failed checks (`report.ok === false`) for external logging or support telemetry |
| `onCheck` | `(report: SafeAreaDiagnosticReport) => void` | | Called after every check, passing or failing |
| `enabled` | `boolean` | `true` | Turn automatic checks on or off |
| `fallbackToBands` | `boolean` | `true` | Fall back to whole-band avoidance while failing, and restore granular regions on recovery |
| `delayMs` | `number` | `1500` | Settle delay after mount, structural metrics changes, or foregrounding |
| `checkOnForeground` | `boolean` | `true` | Re-check when `AppState` returns to `'active'` |
| `deduplicate` | `boolean` | `true` | Only invoke `onIssue` once per distinct failure signature, until a check passes |
| `includeDiagnostics` | `boolean` | `false` | Attach the full raw `getDiagnostics()` payload on `report.diagnostics` |

Returns `{ report: SafeAreaDiagnosticReport | null; fallbackActive: boolean; checkNow: () => Promise<SafeAreaDiagnosticReport> }`.
`fallbackActive` is `true` while views avoid whole bands: fallback is forced on the hook's store (the nearest
`SafeAreaScope`'s, or else the window's), or the platform only has bands (the web, iOS before 27.1), as
`report.fallbackToBands` says.

### `getDiagnostics(): Promise<Record<string, unknown> | null>`

Everything the native side can see about the safe area, status bar, reserved regions, vertical bars, and surrounding
UIKit/Android views, for bug reports. Resolves to `null` on platforms without a native implementation.

### `checkDiagnostics(diagnostics, options?): SafeAreaDiagnosticReport`

Checks a diagnostics payload from `getDiagnostics()` (or a Probe dump `{ providerMetrics, regions, native }`) to verify
that bands are refined, visible UIKit bar controls are covered, and the store matches the key window. It fails whatever
`detectMetricsFallback` would fall back on. Where the platform only has bands (iOS before 27.1), it passes with a
`granular-support` warning and `fallbackToBands: true`, and its summary says so instead of "verified". While a tab bar
shows in the side column, a `tab-bar-bottom` check compares where it ends with `useSystemBars().tabBar.bottom`. A
mismatch is a warning, not a failure.

- `options?: CheckDiagnosticsOptions`: `{ metrics?: GranularSafeAreaMetrics | null; regions?: readonly SafeAreaRegion[] }`.
  `metrics` is compared with the key window's. `regions` is compared with the key window's without `metrics`, and with
  the regions `metrics` give (refined, or whole bands) with it.
- Returns `SafeAreaDiagnosticReport`:

```ts
type SafeAreaDiagnosticReport = {
  ok: boolean; // true when no check failed (warnings do not fail it)
  reason: SafeAreaUnavailableReason | null; // primary machine-readable failure code, or null when passing
  summary: string; // short human-readable summary
  platform: 'ios' | 'android' | 'web' | 'unknown';
  device: SafeAreaDeviceInfo;
  regions: SafeAreaRegion[]; // regions built from the primary window's metrics
  fallbackToBands: boolean; // true when band-avoidance fallback is (or should be) active
  checks: DiagnosticCheck[]; // { id: string; status: 'pass' | 'warn' | 'fail'; message: string }
  failedChecks: DiagnosticCheck[]; // subset of checks with status === 'fail'
  timestamp: string; // ISO-8601 timestamp
  diagnostics?: Record<string, unknown> | null; // populated only by useSafeAreaDiagnostics({ includeDiagnostics: true })
};
```

### `SafeAreaDebugOverlay`

Draws the nearest `SafeAreaScope`'s regions (or the window's without a scope), labelled with their kinds, plus a caption
showing how many there are. Ignores touches. `<SafeAreaScope debug>` renders one automatically; without a scope, render
it last in the app's root view (and inside native sheets/modals if needed). Takes no props.

### Types

`CheckDiagnosticsOptions`, `DiagnosticCheck`, `DiagnosticCheckStatus`, `SafeAreaDiagnosticReport`,
`SafeAreaUnavailableReason`, `UseSafeAreaDiagnosticsOptions`, `UseSafeAreaDiagnosticsResult`.

## `/jest`

A stand-in for `.`, `/reanimated`, `/diagnostics`, and `/testing` in Jest tests. Unlike the other entry points, which
are ES modules only, it also ships as CommonJS (the `require` condition), so Jest with React Native's preset loads it
without transforming it. By default there's nothing to avoid, so
`SafeAreaView` and `AnimatedSafeAreaView` render plain `View`s with no insets. With `<SafeAreaScope mock={...}>` or
`mockSafeAreaMetrics(metrics | null)`:

- `SafeAreaView`, `AnimatedSafeAreaView`, `SafeAreaDefaults`, `useSafeAreaStyle`, and `useParentSafeArea` apply the
  mocked metrics' band insets (`padding`, `margin`, `offset`, `none`, `spacing`, function `children`, and
  `onInsetsChange`; `accessory` adds no region in the mock, and `AnimatedSafeAreaView` writes its insets to `insets`
  without animating). `useParentSafeArea` and a function child's `style()` are the real ones: only a view in
  `mode="none"` gives a style.
- Inside `<SafeAreaScope mock={...}>`, `react-native-safe-area-context`'s `useSafeAreaInsets()` and
  `useSafeAreaFrame()` follow the mock too.
- The hooks compute what they would on that device (`useSafeAreaRegions`, `useSystemBars`, `useSafeAreaDevice`,
  `useSafeAreaInsetsFor`, and `useSystemHeaderItems`, which leaves `navigation` alone and applies `maxVerticalItems`
  overflow collapsing). `useSafeAreaDiagnostics` is a lightweight stand-in whose `checkNow()` resolves to a passing
  report for the mocked device. `ScrollEdgeBleed` renders a plain `View`; `SafeAreaDebugOverlay` renders nothing.
- `SystemBackButton` renders a pressable stand-in with `testID="SystemBackButton"` where the system would show its
  button, carrying `icon` and `systemImage` (the SF Symbol the system draws), and supports both element and
  `(shown) => ReactNode` children.
- `SafeAreaScope` renders a `View` that fills its parent (`flex: 1`) with the other view props, like the real one.
- `getSystemHeaderItems()` sees a screen once its render is committed. An item's `onPress` returns what the handler
  returns, so an async one can be awaited: `await act(() => item.onPress())`; call a synchronous one in a block.

`react-native-safe-area-context` comes through as is, so mock it too:

```ts
jest.mock('react-native-granular-safe-areas', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-granular-safe-areas/reanimated', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-granular-safe-areas/diagnostics', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-granular-safe-areas/testing', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
```

| Test-helper export | |
| --- | --- |
| `fixtures` | Recorded device metrics (same as `/testing`) |
| `mockSafeAreaMetrics(metrics \| null)` | Lay out everything outside a `SafeAreaScope` for these metrics; call with `null` in `afterEach`, which also forgets every screen's header items |
| `getSystemHeaderItems()` | `{ headerRightItems, headerLeftItems, headerBackVisible } \| null`: what the system would show for the most recently mounted screen whose `useSystemHeaderItems` items are shown, with its latest handlers |

Mirrors every value and type from `.`, `/reanimated`, `/diagnostics`, and `/testing` (whose geometry, metrics, and
fixtures it has as they are; `useGranularSafeAreaStore()` and `useGranularSafeAreaMetrics()` read the mock's store),
plus `FixtureName`, `MockSystemHeaderItems`, and `MockSystemHeaderItem`.

## `/testing`

| Export | |
| --- | --- |
| `buildRegions(metrics, options?)` | Regions from metrics |
| `computeElementInsets(element, regions, options?)` | The insets an element needs to clear the regions |
| `safeAreaViewInsets(element, options)` | What a `SafeAreaView` computes: bands or regions, scroll views, what covers it, where it's seen |
| `getSystemBars(metrics, extra?)` | The system chrome (`tabBar`, `bottomBarInset`, `sharedTopBand`, `controls`) |
| `getSystemControls(metrics, extra?)` | The system controls strip |
| `getDeviceInfo(metrics, options?)` | Classify device type, posture, fold, vertical bar edge, hardware/OS metadata, and granular capability |
| `detectMetricsFallback(metrics)` | Check metrics for synchronous fallback conditions |
| `checkDiagnostics(diagnostics, options?)` | Verify that a diagnostics payload reports and refines safe areas as expected |
| `parseMetrics(json)` | Metrics from the native side's JSON. Leaves out rects without a size (a fold may be a line), reads a division without `active` as inactive, and gives a platform it doesn't know bands only (as `'web'`); a missing platform is read as iOS |
| `placementToRect(placement, { width, height })` | A `GranularPlacement` as a rect |
| `metricsFromInsets(width, height, insets, platform?)` | Metrics for a plain safe area |
| `metricsForSubrect(metrics, rect)` | Metrics relative to a part of the screen |
| `fixtures` | Recorded metrics: `iPhoneDuoOuterPortrait`, `iPhoneDuoOuterPortraitWithTabBar`, `iPhoneDuoOuterPortraitWithNativeHeader`, `iPhoneDuoOuterLandscape`, `iPhoneDuoOuterLandscapeCameraAtBottom`, `iPhoneDuoInnerLandscape`, `iPhoneDuoInnerSplitLeft`, `iPhoneDuoInnerSplitLeftWithTabBar`, `iPhoneDuoInnerSplitRight`, `iPhoneDuoInnerBookFold`, `iPhoneDuoInnerPortrait`, `iPhone18ProPortrait`, `iPadProFullScreen`, `iPadProWindow`, `pixel10Portrait`, `pixel10Landscape` |
| `useGranularSafeAreaMetrics()`, `useGranularSafeAreaStore()` | The raw metrics and the store the hooks read (its `scopeId` is its `SafeAreaScope`'s, `0` for the window's) |

`safeAreaViewInsets(element, options)` takes `tracking` and `scrollEdges` with the same defaults as a view.
Provide `scroll: { vertical, horizontal }` to describe the enclosing scroll views. The separate
`buildRegions(metrics, { granular: false })` builds the unrefined list used for `options.bands`.

Types: `SafeAreaTracking`, `SafeAreaScrollEdges`, `BuildRegionsOptions`, `ElementInsetsOptions`, `GranularPlacement`, `SafeAreaFold`, `SafeAreaViewInsetsOptions`,
`SharedTopBand`, `SystemBars`, `SystemControls`, `SystemTabBar`, `GetDeviceInfoOptions`, `SafeAreaDeviceInfo`,
`SafeAreaDevicePosture`, `SafeAreaDeviceType`, `SafeAreaFallbackInfo`, `SafeAreaUnavailableReason`,
`CheckDiagnosticsOptions`, `DiagnosticCheck`, `DiagnosticCheckStatus`, `SafeAreaDiagnosticReport`, `FixtureName`,
`GranularSafeAreaSnapshot`, `GranularSafeAreaStore`, `GranularSafeAreaMetrics`, `ReservedRegionFrame`, `SafeAreaRegion`,
`SystemBarFrame`.
