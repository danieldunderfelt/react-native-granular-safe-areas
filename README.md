<img src="assets/icon.svg" width="64" height="64" alt="">

# react-native-granular-safe-areas

Safe areas that know where the OS UI actually is, and what's covering what.

On the iPhone Duo outer display, the camera, the status bar and the system's vertical tab bar all live in one column on
the right edge. UIKit reports that column as a flat `right: 84` inset. You can pad everything by 84 pt and lose a fifth
of the screen, or ignore it and put buttons under the status bar. With `tracking="regions"`, a fixed view moves its
content clear of just the parts of the column it overlaps. Use `tracking="dynamic"` for moving views. The default,
`tracking="bands"`, keeps content aligned along the whole inset. Backgrounds still run to the edge.

```
iPhone Duo, closed (466 × 678 pt)
┌──────────────────────────┬────┐
│ header       [Sign in] ←─┼ ●  │  0–174: camera, time and signal: pushed in
│ card ........ [badge] ←──┼ 5G │
│                          │ (‹)│  174–222: the back button, as UIKit places it
│ card ────────────────────┼──► │  nothing here: content keeps the full width
│ [next flight ...] [QR] ←─┼ ⌂  │  system tab bar: pushed in
│             [Feedback] ←─┼ ☺  │
└──────────────────────────┴────┘
```

It does more than the Duo needs, on every iPhone:

- **Overlays get only what covers them.** A sheet or modal over a tab screen keeps clear of the home indicator, not of
  the tab bar and the floating buttons it covers.
- **Moving content can dodge the OS UI.** A badge on a scrolling card moves in while it passes the status cluster, on
  the UI thread, optionally animated with Reanimated.
- **Your own floating UI counts.** Mark a boarding pass button or a mini player with `accessory`, and the content
  beneath it keeps clear of it.
- **Custom headers get the system back button and header items** where the system has a place for them.

It builds on [react-native-safe-area-context](https://github.com/appandflow/react-native-safe-area-context) and
re-exports its everyday drop-ins (`SafeAreaProvider`, `useSafeAreaInsets`, `useSafeAreaFrame`, `initialWindowMetrics`,
and its inset types), so one import covers standard safe-area needs. Its `SafeAreaView` is a granular drop-in for that
library's. See the [API reference](docs/api.md) for every export across all entry points, or
[upgrade from 0.8.1](#upgrading-from-081) if you already use the library.

> **Status: early.** Built and tested on the iPhone Duo (physical hardware and simulator, Xcode 27.2, iOS 27.2), on the
> iPhone 18 Pro and iPad Pro simulators, and on the Pixel 10 emulator (Android 17).

## Requirements

- React Native 0.82 or newer, New Architecture (the default since 0.82), and React 19
- `react-native-safe-area-context` 5.11 or newer
- iOS: build with Xcode 27.1 (iOS 27.1 SDK) for the iPhone Duo APIs. Older Xcode builds work, but behave like a regular
  safe area.
- Android: `minSdkVersion` 24 or newer
- Optional: `react-native-reanimated` 4.1 or newer and `react-native-worklets` 0.5 or newer, for `AnimatedSafeAreaView`

## Installation

```sh
pnpm add react-native-granular-safe-areas react-native-safe-area-context
cd ios && pod install
```

Zero-config setup: there's no provider or scope to mount, in the app or in its modals, and nothing to add to Gradle
(the R8/ProGuard rules it needs ship with it).
Expo: use a development build (`npx expo run:ios`, `npx expo run:android`); there's no config plugin to add.

On the web, Metro (Expo) needs nothing either. Bundlers built on webpack 5 (Next.js, Storybook's webpack builder) need
one setting: the package is ES modules (`"type": "module"`), and it imports its platform files without an extension
(`./nativeBridge`, so each platform picks its own), which webpack rejects in ES modules unless `fullySpecified` is off
for it:

```js
// webpack.config.js, or `webpack: (config) => { ... }` in next.config.js
config.module.rules.push({
  test: /\.js$/,
  include: /node_modules[\\/]react-native-granular-safe-areas[\\/]/,
  resolve: { fullySpecified: false },
});
```

## Upgrading from 0.8.1

This release replaces two view options. Update `SafeAreaView`, `AnimatedSafeAreaView`, `useSafeAreaStyle`,
`useSafeAreaInsetsFor` and your defaults. Rebuild the native app so the scroll policy works on both platforms.

| 0.8.1 | New API |
| --- | --- |
| `granular={false}` | `tracking="bands"`, the default |
| `granular` or `granular={true}` | `tracking="regions"` |
| `granular="dynamic"` | `tracking="dynamic"` |
| `avoidScrollingEdges={true}` | `scrollEdges="avoid"` |
| `avoidScrollingEdges={false}` or omitted | `scrollEdges="auto"`, the default. Choose `"ignore"` to suppress scrolling edges even for dynamic single-axis views |
| `SafeAreaGranularMode` | `SafeAreaTracking`. The scroll policy type is `SafeAreaScrollEdges` |

In option objects, use `{ tracking: 'regions', scrollEdges: 'avoid' }`. For a boolean variable use
`tracking={isFloating ? 'regions' : 'bands'}`. The `mode` prop still controls padding, margin, offset or none.

The `/testing` helper `safeAreaViewInsets` also takes `tracking` and `scrollEdges`. Its old `dynamic: true`
maps to `tracking: 'dynamic'`. The separate `buildRegions(metrics, { granular: false })` option still builds
whole bands. `SafeAreaScope refine={false}` still turns off region refinement for a subtree.

[Header results](#header-buttons-drawn-by-the-system) now include actions left out of automatic overflow.
[Shared snapshot types](#regions-system-bars-and-device-info) are read-only.

## Usage

### `SafeAreaView`

`SafeAreaView` takes the same props as react-native-safe-area-context's, so switching over means changing the import.
By default a view keeps clear of the whole inset band on each edge it overlaps, like the regular one. Then you opt the
views that benefit into granular avoidance, one by one.

```tsx
import { SafeAreaView } from 'react-native-granular-safe-areas';

// A list row: kept clear of the whole side column, so it never goes under the OS UI however far it scrolls.
<SafeAreaView edges={['left', 'right']} style={styles.row}>…</SafeAreaView>

// A header: the background runs under the status cluster, the content moves in next to it.
<SafeAreaView tracking="regions" edges={['top', 'left', 'right']} style={styles.header}>…</SafeAreaView>

// A floating button: moved as a whole, and only if something is actually beside it.
<SafeAreaView tracking="regions" mode="offset" spacing={8} style={styles.fab}>…</SafeAreaView>

// A badge on a scrolling card: moves in only while it passes the status cluster or a bar.
<SafeAreaView tracking="dynamic" mode="offset" edges={['left', 'right']} style={styles.badge}>…</SafeAreaView>
```

### Choosing how to track obstacles

`tracking` decides which obstacles count. `mode` decides how the view applies the result.

| `tracking` | What the view avoids | Typical use |
| --- | --- | --- |
| `"bands"` (default) | The whole inset band along each overlapping edge, plus other obstacles such as floating bars | Full-width rows that should stay aligned |
| `"regions"` | Individual regions where the view is laid out. Inside a scrolling container it uses bands so the layout stays stable | Fixed headers, maps, floating controls |
| `"dynamic"` | The regions that overlap the current position as the view moves | Badges on scrolling cards and controls on moving panels |

All three respond to layout and system UI changes, including rotation, folding and newly visible bars.
When the platform only knows an entire band, that band is the smallest available region.
See [Moving content](#moving-content) for how transforms and animations affect measurement.

### Scrolling edges

A vertical list scrolls towards the top and bottom. A horizontal carousel scrolls towards the left and right.
`scrollEdges` decides which of those edges the child should handle. Edges disabled by `edges` stay disabled.

| `scrollEdges` | Behavior on each scrolling axis |
| --- | --- |
| `"auto"` (default) | Leave it to the scroll view's content inset, except when `tracking="dynamic"` and all active edges lie on that axis. In that case the child avoids those edges. |
| `"avoid"` | Keep the requested edges, including when the view also requests edges on the other axis. |
| `"ignore"` | Always leave the scrolling edges to the scroll view, including for a dynamic view requesting only those edges. |

For example, inside a horizontal carousel this badge moves away from the right edge only while a region covers it.

```tsx
<SafeAreaView tracking="dynamic" edges={['right']} mode="offset">
  <Badge />
</SafeAreaView>
```

If the carousel already pads its content on the right, set `scrollEdges="ignore"` on the badge. If a badge
needs to avoid both top and right, set `edges={['top', 'right']}` and `scrollEdges="avoid"` to keep both.

Static views measure across the visible scrolling extent, including rows first measured off screen.
With `scrollEdges="avoid"` a static row in a vertical list can therefore get both top and bottom insets.
Restrict `edges` if only one end matters. A pager (`pagingEnabled`) is measured where its pages come to rest.

### Applying the insets

| `mode` | What happens | Use it for |
| --- | --- | --- |
| `padding` (default) | The children move in; the view's box and background stay | Containers sized by their parent: headers, bottom bars, rows |
| `margin` | The view's box moves in, and so does what's laid out next to it | Like safe-area-context's `margin` mode |
| `offset` | The whole view moves, with a transform on top of its own | Floating buttons, badges, anything sized by its content |
| `none` | Nothing; read the insets with `onInsetsChange`, `useParentSafeArea`, or a function child | Layouts of your own and `contentContainerStyle` |

`edges` works as in react-native-safe-area-context: a list of edges, or an object with `'additive'` (add the inset to
the view's own padding or margin), `'maximum'` (use whichever is larger) or `'off'` per edge. The view's own padding is
read the way React Native lays it out: `paddingStart`/`paddingEnd`, the `paddingInline`/`paddingBlock` aliases and the
shorthands count, and in a right-to-left app the inset goes on the edge it belongs to.

For example, at an 84 pt column with 16 pt of existing margin, an additive edge gives 100 pt total and a maximum
edge gives 84 pt. The first uses the outer edge of the original margin. The second adds only the remaining overlap.
For logical styles, set `direction` on the safe-area view or its enclosing safe-area scope when a subtree differs
from the app's direction. JS cannot infer direction changes on arbitrary intervening views.

A view in `padding` mode that's sized by its content (a pill, a floating button) grows with its padding, which moves
its edges into or out of what it avoids. When it grows by exactly the padding it got, it keeps that padding instead of
chasing it, and warns in development: give such a view `offset` instead. `useSafeAreaStyle` in `padding` mode does
the same for its root.

### Minimum clearance: `spacing`

The inset is the overlap: how far the view reaches into what it avoids. What that does to the content depends on who
owns the padding around it:

```
The view owns its padding                    The parent owns it
┌─ view, padding 16 ─────────┬────┐          ┌─ parent, padding 16 ───────┬────┐
│ [content]       16 + 84 →  │ ●  │          │  ┌─ view ──────────────┐   │ ●  │
│                            │    │          │  │ [content]      68 → │   │    │
```

On the left, an additive inset adds to the view's own 16 pt, so the content stays 16 pt from the status cluster. On the
right, the view has no padding of its own, so the content ends flush against it. Rather than keeping track of which
case a view is in, give it `spacing`:

```tsx
<SafeAreaView tracking="regions" edges={['top', 'right']} spacing={16} style={styles.card}>…</SafeAreaView>
```

With `spacing`, each edge gets whichever is larger: the view's own padding (or margin), or the overlap plus `spacing`.
The content ends up 16 pt from the OS UI in both cases above, and a view clear of everything keeps its own padding.
When `edges` is omitted or passed as a list, `spacing` automatically treats those edges as `'maximum'`; if you pass
explicit edge modes as an object (`edges={{ right: 'additive' }}`), those modes are kept, so an additive edge gets its
own padding plus the overlap plus `spacing`. A negative `spacing`, or one that isn't a finite number, counts as 0.

### Components whose root you don't control

A `SafeAreaView` is a view of its own. Wrapping a component in one changes the layout when the component's root is
what's laid out: a `Pressable` with `flex: 1`, a button stretched by its parent. `useSafeAreaStyle` works on the root
itself. It gives you a style to put on the root and a `probe` to render inside it: an invisible, absolutely positioned
view that fills the root and measures it natively, the same way a `SafeAreaView` measures itself.

```tsx
import { useSafeAreaStyle } from 'react-native-granular-safe-areas';

function Button({ style, children, ...props }: ButtonProps) {
  const safeArea = useSafeAreaStyle({ edges: ['left', 'right'], tracking: 'regions', style: styles.button });
  return (
    <Pressable {...props} style={(state) => [styles.button, resolve(style, state), safeArea.style]}>
      {safeArea.probe}
      {children}
    </Pressable>
  );
}
```

It takes the options of `SafeAreaView`, `mode` included, plus `style`: the root's own style, so additive and maximum
edges build on its padding. It returns `style`, `insets` and `probe`. The root must render its children (a `Pressable`
and any `View` do).

On iOS and Android every `SafeAreaView` is a native view that measures itself, and applies `offset` itself, in the
same frame, also while Animated's native driver or Reanimated animates its transform. Padding and margin change
layout, which only React Native can do, so when they change, JS applies them a frame or two later. A view is measured
as laid out, without its own `transform`, so animating it never feeds back into its insets.

### Moving content

`tracking="dynamic"` follows layout, scrolling and movement of ancestors. Native measurement excludes the
view's own transform to avoid feedback. To track a gesture or animation, transform a parent of the safe-area view.
On iOS the view observes its ancestors and measures before Core Animation commits, with a follow-up check for
late changes. Android checks dynamic views before drawing. The web follows layout and scroll events. A CSS
animation alone may move a view without generating either event.

Use `offset` for moving content. A native `SafeAreaView` can apply the translation without a JS round trip.
Padding and margin change layout, which can take another frame or two. Accessory frames, callbacks and
React-rendered children still involve JS. Native hosts share serialized geometry for identical inputs, and
moving an accessory can update the hosts without invoking children whose insets stayed the same.

An offset translates the whole box. If the first move would hit another region, the view looks for a clear
position along the allowed directions. With too little room to fit, it may have to accept a clipped position
or overlapping content. For example, a full-width header cannot slide between two occupied side columns.
Use padding for that layout. Supply transforms in array form when combining them with an offset.

### Animating with Reanimated

`react-native-granular-safe-areas/reanimated` is an optional entry point; the main entry never imports Reanimated.
`AnimatedSafeAreaView` takes everything `SafeAreaView` takes (`tracking`, `scrollEdges`, `accessory`, `spacing`,
`avoidUnderlying`, function children, and all), plus:

- `transition` animates every change of the insets with any Reanimated animation, for `offset` and `padding`:

  ```tsx
  import { AnimatedSafeAreaView } from 'react-native-granular-safe-areas/reanimated';
  import { withSpring } from 'react-native-reanimated';

  function spring(to: number) {
    'worklet';
    return withSpring(to);
  }

  <AnimatedSafeAreaView tracking="dynamic" mode="offset" edges={['left', 'right']} transition={spring} style={styles.badge}>
    <Text>Check-in open</Text>
  </AnimatedSafeAreaView>
  ```

- `insets` hands you the insets as a shared value, for animations of your own. Use it with `mode="none"`:

  ```tsx
  const insets = useSharedValue({ top: 0, right: 0, bottom: 0, left: 0 });
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: withSpring(-insets.value.right) }],
    opacity: withTiming(insets.value.right > 0 ? 0.9 : 1),
  }));

  <AnimatedSafeAreaView tracking="dynamic" mode="none" insets={insets} style={[styles.badge, style]} />
  ```

The native view reports new insets as an event that Reanimated handles on the UI thread as it's dispatched, the
same way `useAnimatedScrollHandler` handles scrolling, so the animation starts on the next frame without a trip through
JavaScript. `margin` changes the layout around the view, so it changes without animating.

### Sheets, modals and overlays: what covers a view

A native view uses the order and clipping of its host hierarchy. On the web and before the first native
measurement, the library estimates accessory order from the tree. That estimate can miss a custom `zIndex`
or a CSS stacking context. When two accessories overlap, the one drawn on top wins, including when both
request `avoidUnderlying`. This prevents a cycle in which each tries to move away from the other.

- **System UI** is drawn on top of everything: the status bar and the iPhone Duo's status cluster, cameras and the
  Dynamic Island, the home indicator. Views avoid it according to their selected edges and region kinds.
- **App UI** (navigation and tab bars, the Duo's vertical bar items, the system back button, and your own accessories)
  only covers what's drawn beneath it.

A sheet or modal is drawn on top of the screen it came from, and so is a bottom sheet or overlay drawn in JavaScript at
the root of the app. So content in a sheet ignores the tab bar and the accessories of the screen underneath, and still
keeps clear of the home indicator:

```
A tab screen with a boarding pass button          The same with a sheet over it
┌─────────────────────────┐                       ┌─────────────────────────┐
│ list ...                │                       │ list ...                │
│ last card               │ ← the list ends       ├─────────────────────────┤
│ [ boarding pass ]       │   above all three     │ sheet                   │
│ [ Trips  Probe  Me ]    │                       │ [ Done ]                │ ← 34 pt: the home
│          ───            │                       │          ───            │   indicator only
└─────────────────────────┘                       └─────────────────────────┘
```

On the iPhone Duo, a sheet covers the vertical tab bar in the column, so content in it uses the full width. A
full-screen modal reaches up to the status cluster, which is drawn on top of it, so it keeps clear of that.

A view is also only seen inside its clipping ancestors (a sheet, a scroll view, `overflow: hidden`), and what can't
reach that area can't cover it. A sheet that starts below the Duo's status cluster has nothing to avoid in the column,
even avoiding whole bands, and a list only keeps clear of what's beside its own scroll view.

Native sheets and modals are measured where they come to rest while they're still sliding in, so their content is right
before it's on screen.

For a transparent overlay that should keep clear of the UI underneath anyway, such as a toast that sits above the tab
bar rather than over it, set `avoidUnderlying`.

### Accessories

Add `accessory` to a `SafeAreaView` to mark your own UI floating over the content (a boarding pass button, a mini
player, a tab bar you draw yourself) as something other views avoid. Because it's a `SafeAreaView`, it keeps clear of
the OS UI itself:

```tsx
import { SafeAreaView } from 'react-native-granular-safe-areas';

<SafeAreaView accessory tracking="regions" edges={['left', 'right', 'bottom']} style={styles.boardingPass}>
  <BoardingPassButton />
</SafeAreaView>
```

Content in the same screen moves clear of it; sheets and modals on top of it ignore it. `accessory` (`true`) attaches
the view to the screen edge it's closest to, so content beneath it moves away from that edge; pass an edge
(`accessory="bottom"`) to choose another.

The region follows the visible part of the accessory, including its own offset and clipping. A hidden or fully
clipped accessory releases its space. Use `tracking="dynamic"` when the accessory itself must continually adjust
to obstacles during movement.

### Insets for the content of a view

For content that applies insets itself, such as a `ScrollView` or `FlatList`'s `contentContainerStyle`, use
`mode="none"` so the `SafeAreaView` only measures, and read its insets either through a function child or with
`useParentSafeArea()`:

```tsx
// Render-prop child: no need to split out a separate component.
function Screen() {
  return (
    <SafeAreaView mode="none" edges={['right', 'bottom']} spacing={16} style={{ flex: 1 }}>
      {(safeArea) => (
        <FlatList contentContainerStyle={[styles.content, safeArea.style(styles.content)]} … />
      )}
    </SafeAreaView>
  );
}
```

Or from a nested component with `useParentSafeArea`:

```tsx
function Screen() {
  return (
    <SafeAreaView mode="none" edges={['right', 'bottom']} spacing={16} style={{ flex: 1 }}>
      <List />
    </SafeAreaView>
  );
}

function List() {
  // Combines styles.content with the SafeAreaView's insets, respecting spacing / maximum / additive, shorthands and RTL.
  const safeArea = useParentSafeArea(styles.content);
  return <FlatList contentContainerStyle={[styles.content, safeArea.style]} … />;
}
```

Or without adding a wrapper view at all, render `useSafeAreaStyle`'s `probe` in the container around the list and pass
`safeArea.style` to `contentContainerStyle`:

```tsx
function Screen() {
  const safeArea = useSafeAreaStyle({ edges: ['right', 'bottom'], spacing: 16, style: styles.content });
  return (
    <View style={{ flex: 1 }}>
      {safeArea.probe}
      <FlatList contentContainerStyle={[styles.content, safeArea.style]} … />
    </View>
  );
}
```

The view measures its own box, so in a tab screen the list ends above the tab bar and your accessories, and in a sheet
only above the home indicator.

Only a view that leaves its insets to its content (`mode="none"`) gives a style to apply. Inside one in `padding` or
`margin` mode, the view already applied them: `insets` says what it applied, and `style` (and a function child's
`style()`) is `null`, so a component that pads itself with `useParentSafeArea` can sit in any `SafeAreaView` without
padding twice. Outside a `SafeAreaView`, and inside one in `offset` mode, which moves as a whole, `insets` are zero and
`style` is `null`.

### Insets for a layout of your own

`useSafeAreaInsetsFor` gives the insets for a position you describe, for you to apply yourself, like
`useSafeAreaInsets()`. Nothing is measured, and the component re-renders only when those insets change.

```tsx
import { useSafeAreaInsets, useSafeAreaInsetsFor } from 'react-native-granular-safe-areas';

function Header() {
  const { top } = useSafeAreaInsets();
  // A full-width strip at the top. On the Duo, `right` is 84 only because the status cluster is beside it.
  const insets = useSafeAreaInsetsFor({ top: 0, height: top + 56 }, { tracking: 'regions' });
  return (
    <View style={{ height: top + 56, paddingTop: insets.top, paddingRight: 16 + insets.right }}>
      ...
    </View>
  );
}
```

Describe the position as you would absolutely position the element. Missing sides stretch to the scope's
edges, so `{ top: 0, height: 56 }` spans its width. Omitting the placement measures the entire scope, including
published app UI. Pass `scrollable: 'vertical'` or `'horizontal'` to apply the [scrolling rules](#scrolling-edges).
With `tracking: 'dynamic'` supply the current position on each update. This hook has no host to follow and
installs no scroll listener. Pass its options directly, independently of `SafeAreaDefaults`.

### Regions, system bars and device info

The library shares snapshots between consumers. TypeScript treats device info, bars, regions and metrics
as read-only, down to nested frames and arrays. If you need to sort or edit a value, copy the relevant parts
first. For example, `[...controls.free].sort((a, b) => b.height - a.height)` leaves the original order intact.
A selector can still create an object of your own.

`useSafeAreaRegions()` returns the regions the OS and the app draw over in the current window or scope.

```ts
type SafeAreaRegion = Readonly<{
  kind: 'inset' | 'status' | 'cutout' | 'controls' | 'accessory' | 'fold';
  edge: 'top' | 'right' | 'bottom' | 'left' | null; // the edge it hugs; null for a floating one (a fold)
  side?: 'top' | 'right' | 'bottom' | 'left'; // for a corner region, the other edge it hugs
  frame: Readonly<Rect>; // in scope coordinates
  orientation?: 'vertical' | 'horizontal'; // for a fold: which way the whole fold runs
  kinds?: readonly SafeAreaRegionKind[]; // for an inset band: what's known to be in it, such as ['inset', 'status', 'cutout']
  owner?: number; // the view drawing app UI; absent for system UI, which covers everything
}>;
```

| Kind | What it is |
| --- | --- |
| `status` | The status bar and what's in it: time, signal, battery. On the iPhone Duo, the whole status cluster |
| `cutout` | A camera or sensor housing outside the bands: a punch-hole, the Dynamic Island, the iPhone Duo's camera. Also a rounded display corner at the end of a band that's broken down, as far as UIKit keeps its bars from it: at the ends of the Duo's column, and at the far end of the Duo inner display's top band in portrait (16 pt) |
| `controls` | Controls drawn over the app: UIKit's navigation, tab and tool bars, the Duo's vertical bar items, an iPad window's controls, the system back button |
| `accessory` | Your own UI floating over the content, marked with `<SafeAreaView accessory>` |
| `fold` | A fold or hinge that divides the app: on the iPhone Duo while the hinge is partly open, as `useSafeAreaDevice()`'s `fold.active` and `'half-opened'` posture say |
| `inset` | A safe-area inset band the platform didn't break down further, avoided as a whole. Its `kinds` say what's known to be in it, and `avoid` matches them: `avoid={['status']}` avoids a whole band with the status bar in it. The column the Duo's inner display in left Split View gets for its bars, which isn't a safe-area inset, is only `controls` |

`useSystemBars(selector?)` returns all system chrome around the app — `{ tabBar, bottomBarInset, sharedTopBand, controls }` — and accepts an optional selector (shallow-compared by default, so inline selectors returning plain objects don't trigger extra re-renders):

- `tabBar`: `{ edge, frame, bottom }`. `edge` follows the visible UIKit tab bar or tells you where one would go. On
  the Duo it's the side column when closed, the right column when open full-screen in landscape, and the outer edge
  of each Split View pane. A regular-width iPad window uses `'top'`. The default elsewhere is `'bottom'`, including
  the Duo open in portrait. `frame` is the visible UIKit tab bar's `{ x, y, width, height }` in window/scope
  coordinates, or `null` when none is visible. It comes directly from `tabBarFrame` in the platform metrics.
  Android has no system tab bar, so its frame is always `null`.

  `bottom` is set where `edge` is `'left'` or `'right'`. It's the y, in window/scope coordinates, that the tab bar's
  bottom edge sits on, whether the tab bar is showing or not. A tab screen and a pushed screen that hides the tabs
  get the same value, push and pop transitions don't move it, and while the tab bar shows it equals
  `frame.y + frame.height`. It's `null` for tab bars on the top or bottom edge (iPad, Android, the Duo open in
  portrait) and before iOS 27.1. UIKit doesn't report this line, so the library works it out. The tab bar sits on
  the line UIKit floats a bottom bar on (`bottomBarInset`), or above the camera when the camera is at the bottom
  of the column (the closed Duo in landscape-right). This was checked on the Duo simulator in every layout with a
  side column. The diagnostics warn (`tab-bar-bottom`) if a visible tab bar ends anywhere else.
- `bottomBarInset`: on iOS 27.1+, UIKit's `edgeInsets(for: .bar(onEdge: .bottom, extent: 48)).bottom` (or `null`
  elsewhere) — how far above the bottom edge UIKit floats a 48 pt bottom bar so a custom composer or action bar aligns
  with the system tab bar.
- `sharedTopBand`: `{ height, left, right, center } | null`. Non-null when the top safe-area band holds only a single
  corner status cluster (iPhone Duo inner display in portrait, or folded in horizontal-bar mode). `center` is the
  vertical midline (y in window/scope coordinates) that UIKit aligns top-bar controls and the status items on.
  With `tracking="regions"`, a short header at that height moves its content sideways past the cluster and retains
  the full 82 pt top band. A header whose own top padding already clears the band keeps its full width.
  It also keeps clear of the rounded corner at the other end of the band (16 pt on the Duo inner display), which
  `left` and `right` leave out: they're the cluster's width on its side and 0 on the other.
- `controls`: the strip along one edge where the system puts its controls and yours may join (the iPhone Duo's vertical
  bar, or an Android desktop caption bar that the app draws under), or `null`: `edge`, `strip`, `occupied` (stretches
  that overlap merged, ones that only touch kept apart), `free`, `itemSize`, `availableSlots`, `center`, `status`,
  `statusEdge` (`'start' | 'end' | null`), `start` (on Android, where its first window button starts), `cameras`, and
  `hasBars`. The `hasBars` flag says whether the strip takes controls, even while the bars are hidden. It's `true`
  for the Duo's vertical bar and Android desktop caption bars. It's `false` when UIKit places tabs on another
  edge or the only visible bar is a horizontal bottom bar.

```tsx
import {
  SafeAreaView,
  useSafeAreaInsets,
  useSystemBars,
} from 'react-native-granular-safe-areas';

// Subscribe only to what your component reads:
const { tabEdge, bottomBarInset } = useSystemBars((bars) => ({
  tabEdge: bars.tabBar.edge,
  bottomBarInset: bars.bottomBarInset,
}));

// Level a custom header row with the status items in the shared top band on Duo inner portrait:
const HEADER_HEIGHT = 48;
const { top: topInset } = useSafeAreaInsets();
const sharedTopBand = useSystemBars((bars) => bars.sharedTopBand);
const headerTop = sharedTopBand ? sharedTopBand.center - HEADER_HEIGHT / 2 : topInset + 8;
// <SafeAreaView tracking="regions" edges={['left', 'right']} style={{ position: 'absolute', top: headerTop, left: 0, right: 0, paddingHorizontal: 16 }}>
//   <HeaderRow />
// </SafeAreaView>

// Line a custom header button up with the camera only when the cluster sits at the top of the strip:
const BUTTON_SIZE = 44;
const controls = useSystemBars((bars) => bars.controls);
const camera = controls?.statusEdge === 'start' ? controls.cameras[0] : undefined;
const top = camera ? camera.y + camera.height / 2 - BUTTON_SIZE / 2 : 12;
```

A floating action bar that lines up with the tab bar's bottom edge on every screen. On the Duo it sits on the
same line on a tab screen and on a pushed screen without tabs, so it doesn't jump on push and pop. The bottom
safe-area inset is a different line. Closed in portrait, the tab bar ends 24 pt above the bottom edge and the inset
is 34 pt, so a bar placed by the inset would sit 10 pt higher on screens without the tabs.

```tsx
import type { ReactNode } from 'react';
import {
  SafeAreaView,
  useSafeAreaFrame,
  useSafeAreaInsets,
  useSystemBars,
} from 'react-native-granular-safe-areas';

function FloatingActionBar({ children }: { children: ReactNode }) {
  // The window's height, as `tabBar.bottom` is in window coordinates (in a `SafeAreaScope`, use the scope's height).
  const { height } = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  const tabBarBottom = useSystemBars((bars) => bars.tabBar.bottom);
  // `null` where the tab bar isn't in a side column: place the bar as you otherwise would there.
  const bottom = tabBarBottom === null ? insets.bottom + 8 : height - tabBarBottom;
  return (
    // `edges` keeps it beside the Duo's side column, which holds the tab bar.
    <SafeAreaView edges={['left', 'right']} style={{ position: 'absolute', left: 0, right: 0, bottom }}>
      {children}
    </SafeAreaView>
  );
}
```

`useSafeAreaDevice(selector?)` classifies the current device into 9 fields — `type` (`'phone' | 'tablet' | 'foldable' | 'desktop' | 'web' | 'unknown'`), `posture` (`'standard' | 'folded' | 'unfolded' | 'half-opened' | 'windowed'`), `platform`, `granularSupported`, `verticalBarEdge` (`'left' | 'right' | null`), `fold` (`{ frame, orientation, active, placement } | null`), `isSplitView`, `model`, and `systemVersion`. Like `useSystemBars`, it takes an optional selector with shallow equality by default:

```tsx
import { useSafeAreaDevice } from 'react-native-granular-safe-areas';

// The side for navigation and tab controls on the Duo when closed or open in landscape, including Split View.
const verticalBarEdge = useSafeAreaDevice((device) => device.verticalBarEdge);

// Adapt layout to device posture, fold geometry, and Split View:
const { type, posture, fold, isSplitView, granularSupported } = useSafeAreaDevice((device) => ({
  type: device.type,
  posture: device.posture,
  fold: device.fold,
  isSplitView: device.isSplitView,
  granularSupported: device.granularSupported,
}));
```

When `'fold'` is included in `avoid`, views evaluate folds against the remaining usable box after subtracting
side/vertical bands and move along the fold's perpendicular axis into the wider half. A fold is a region only while it
divides the app (a partly open hinge), and a scope gets the part of it, and of any camera, inside the scope.
`isSplitView` is `true` in a Split View pane bordering the hinge, not in a scope that only reaches it.

`ScrollEdgeBleed` wraps a `ScrollView` / `FlatList` inside a column padded away from the iPhone Duo's vertical bar. On
iOS 27.1+, it widens the underlying `UIScrollView` under the vertical bar while keeping its content inside the safe
area, so UIKit's scroll-edge blur and scroll indicator extend cleanly under the glass bar (matching Apple's system
apps). No-op on other devices and platforms.

**Floating UI above whichever tab bar there is** doesn't need `useSystemBars()`, though. UIKit's tab bar is a
`controls` region wherever it is, so a view with `tracking="regions"` and `mode="offset"` moves clear of it by exactly as much as it
overlaps:

```tsx
// Pinned to the bottom right. Over a bottom tab bar it moves up; on the Duo, where the tab bar is in the column
// beside it, it moves left; with no tab bar it stays.
<SafeAreaView tracking="regions" mode="offset" edges={['bottom', 'right']} spacing={8} style={styles.fab}>
  <ScanButton />
</SafeAreaView>
```

A tab bar you draw yourself counts too once it's a `<SafeAreaView accessory>`.

### iPad windows

An iPad window that doesn't fill the screen has its controls (close, minimize, arrange) in its top-left corner, over
the app. UIKit's safe area leaves them out, and a navigation bar moves its items past them, but a header drawn in
JavaScript slides under them. Here they're a `controls` region in the corner, and a view gets out of their way the way
UIKit's own bars do:

- **Level with them**, like a header or a button in it: the view moves sideways, past the controls, and keeps its
  height. Moving down would take more than half of it.
- **Taller than that**, like a whole screen or a sidebar: the view starts below them.

```
iPad, a window smaller than the screen
┌─(●●●)─[‹ Trip]──[Sign in]─┐  a header: its content moves past the controls
│                           │
│ ┌───────────────────────┐ │  a screen below the header: nothing to avoid
```

Edges you leave out decide it too: a header without `'left'` in its `edges` moves down instead. When the window fills
the screen, the controls are in the status bar and there's nothing to avoid.

### System back button

UIKit puts a navigation controller's back button in its own controls: on the iPhone Duo, at the top of the vertical
bar, right below the status cluster. Screens with a custom header (`headerShown: false`, JavaScript navigation, a
floating button over a hero image) don't get it. Wrap your own back button in `SystemBackButton`:

```tsx
import { SystemBackButton } from 'react-native-granular-safe-areas';

<SystemBackButton onPress={() => navigation.goBack()}>
  <MyBackButton onPress={() => navigation.goBack()} />
</SystemBackButton>
```

Where UIKit puts controls in the side column, a system glass button replaces your button at UIKit's own size
(`48 × 48`). This includes the closed Duo, the outer edge of each Split View pane and the full-screen inner
display in landscape. In full-screen landscape, Back stays under the status cluster on the right when you push
a screen that hides the tabs. In `useSystemBars()`, `tabBar.frame` becomes `null`, `tabBar.edge` stays `'right'`, and
`tabBar.bottom` stays where the tab bar ended.
With horizontal bars, as on a regular iPhone or the Duo open in portrait, your own button stays in place.

- **Part of the screen.** The button slides in and out with its screen. During a swipe back, UIKit can temporarily
  put the incoming screen's tabs along the bottom. `useSystemBars()` reports those visible tabs, but `tabBar.bottom`
  stays on the column's line. The outgoing screen keeps its back button and header items in the column until you
  finish or cancel the swipe.
- **Follows the status cluster**, and moves when it grows (a Live Activity).
- **Other views avoid it** as a `controls` region; a sheet over it ignores it.
- **One at a time.** Every screen can offer one; the most recent screen that is showing wins. Screens below the top of
  a stack and unselected tabs drop out on their own, because UIKit takes their views out of the window. So does a
  screen that stays mounted but hidden: `opacity: 0`, `display: 'none'`, or slid outside the window / a clipping
  ancestor with a transform such as `translateY` (including UI-thread animations). For anything else that keeps a
  mounted screen from the user, turn its button off with `enabled`.
- **Gives way to UIKit.** If a native header already shows its back button there, your own stays.

| Prop | Default | |
| --- | --- | --- |
| `onPress` | | Called when the system's button is pressed |
| `enabled` | `true` | Turn the system's button off, e.g. while the screen can't go back |
| `icon` | `'back'` | `'back'` (chevron) or `'close'` (cross, for modals) |
| `accessibilityLabel` | Child label, then Back or Close | An explicit label wins. iOS uses localized app strings when available |
| `children` | | Your own back button (hidden while the system shows its own), or a function `(shown) => ReactNode` that always renders |
| `keepSpace` | `false` | Keep your button laid out (invisible, untouchable, hidden from screen readers) while the system shows its own, instead of unmounting it, so a header row keeps its title where it was. Does not apply to function children |

When simply hiding your button isn't enough (for example, a header title that should shift over when the system shows
the back button), pass a function child:

```tsx
<SystemBackButton onPress={navigation.goBack}>
  {(shown) => (
    <Header>
      {shown ? null : <MyBackButton onPress={navigation.goBack} />}
      <Title style={{ marginLeft: shown ? 16 : 0 }} />
    </Header>
  )}
</SystemBackButton>
```

### Header buttons drawn by the system

A screen with a native header gets its back button and header items in the system's controls; on the iPhone Duo,
UIKit draws them in the vertical bar as Liquid Glass. A screen with a header of its own (`headerShown: false`) gets
none of that. `useSystemHeaderItems` gives it back, through the same native path: where the system has a place for its
controls, the screen gets a native header that is transparent and empty, with your items, and UIKit takes the back
button and the items out of it into the vertical bar. Your app never positions a button.

Import `useSystemHeaderItems` directly from `'react-native-granular-safe-areas'` and pass `navigation` from either
`@react-navigation/native` or `expo-router`:

```tsx
import { useNavigation } from '@react-navigation/native'; // or 'expo-router'
import { useSystemHeaderItems } from 'react-native-granular-safe-areas';

function TripDetails() {
  const navigation = useNavigation();
  const { shown, omittedRightItems } = useSystemHeaderItems(navigation, {
    maxVerticalItems: 'auto',
    headerRightItems: [
      { type: 'button', label: 'Share', icon: { type: 'sfSymbol', name: 'square.and.arrow.up' }, onPress: share },
    ],
  });
  return (
    <>
      <Hero />
      {shown ? null : <FloatingBackButton />}
      {!shown || omittedRightItems.length > 0 ? <ShareButton onPress={share} /> : null}
    </>
  );
}
```

- **On the Duo when closed or open in landscape**, including Split View, UIKit puts the back button in the vertical
  bar with your items below it. Touches go through the empty header, and your own header still reaches the top.
  `shown` is `true`. Hide your own back button and any actions the header handles.
- **Everywhere else** the screen gets `fallback`, `{ headerShown: false }` by default, and your header shows its own
  buttons. It switches when the system UI changes, such as when the open Duo rotates to portrait. Where the screen
  never had the system's header (a regular iPhone, Android), `fallback` is set as given, on top of the screen's own
  options, and nothing else is touched.

**Keep actions reachable when space runs out.** With `maxVerticalItems: 'auto'`, both sides share the
available slots. If a side has no room even for an overflow button, `omittedLeftItems` or `omittedRightItems`
contains its original buttons and menus in input order. Actions accessible through More are already handled.
The arrays are empty for fixed limits, disabled headers and fallback layouts. In the example above Share
is the only right action, so the screen can show it separately whenever that array has an item.

The items are those of `unstable_headerRightItems` (and `headerLeftItems` for `unstable_headerLeftItems`): buttons,
menus, spacing, SF Symbols, badges. Passing a typed `NativeStackNavigationProp` automatically types the items and
`fallback`. Inline items and handlers are fine: the header is only set again when what it shows changes (for a custom
item, its element's props, not its handlers or `ref`), and handlers call the latest committed code. For otherwise identical
actions, use stable identifiers where the navigator supports them. If a stale menu press is ambiguous after a reorder,
the library ignores it. The back button pops the screen natively. Intercept it with `usePreventRemove`. Set
`headerBackVisible: false` to leave it out.

| Option | Default | |
| --- | --- | --- |
| `headerRightItems`, `headerLeftItems` | | The items, as for `unstable_headerRightItems` and `unstable_headerLeftItems` |
| `headerBackVisible` | `true` | Show UIKit's back button where there's a screen to go back to |
| `maxVerticalItems` | | Cap interactive items before collapsing extras into an overflow menu; `'auto'` computes the stable column capacity from the column height, status cluster, back button, and vertical tab bar. With `'auto'`, where the column has no room left, items that can go into a menu are left out rather than put in an overflow button over the tab bar; pass a number to keep the overflow button. Items that can't go into a menu (custom elements, a `menu` item without its `menu`) always stay |
| `overflowMenu` | `{ label: 'More', icon: ellipsis }` | Customizes the overflow menu button created by `maxVerticalItems` |
| `fallback` | `{ headerShown: false }` | The screen's header options where the system has no place for its controls, set as given on top of the screen's own |
| `enabled` | `true` | `false` selects `fallback`. A blurred route can hold its disabled native header until focus returns |

Where the system's header shows, it sets the screen's header options, so header options that matter there belong in
`fallback`, not elsewhere for that screen (`navigation.setOptions`, `<Stack.Screen options>`). When it switches to
`fallback` (the open Duo rotates to portrait, or the component that calls it unmounts while the screen stays),
each option the system's header set that `fallback` leaves out goes back to native-stack's default, and `headerShown`
to `false`: React Navigation can't bring back a screen's own value once `setOptions` replaced it. It needs a
native-stack version with `unstable_headerRightItems`. On screens that use it, `SystemBackButton` isn't needed.

**Only native-stack screens have a header to set.** The hook sets the options of the screen it's in, and only a
native stack turns them into a UIKit navigation bar whose items move into the vertical bar. A screen rendered by
anything else gets options nothing draws: the root of a tab that renders through `<Slot />`, a JS stack
(`@react-navigation/stack`), a tab navigator's own screens, a modal outside a stack. There, `shown` is still `true` on
the Duo, so your own buttons would hide with nothing in their place. Render such a screen in a native stack (in Expo
Router, a `_layout` with `<Stack />` instead of `<Slot />`, even for a single screen), or pass `enabled: false` and use
`SystemBackButton` and `useSystemBars((bars) => bars.controls)` for its buttons.

### Options

| Option | Default | |
| --- | --- | --- |
| `edges` | all four | Edges the element may be pushed in from, as a list or per edge |
| `tracking` | `'bands'` | `'bands'` for whole bands, `'regions'` at layout or `'dynamic'` as the position changes |
| `mode` | `'padding'` | `SafeAreaView`, `AnimatedSafeAreaView`, and `useSafeAreaStyle`. `padding`, `margin`, `offset` or `none` |
| `spacing` | `0` | Minimum clearance (in points) from what the element avoids; with `edges` omitted or a list, views and `useSafeAreaStyle` use `'maximum'` edges. Below 0, or not a finite number, it's 0 |
| `accessory` | `false` | `SafeAreaView` and `AnimatedSafeAreaView`. `true` or an `Edge`; marks the view as floating app UI other views avoid |
| `avoid` | everything except `'fold'` | Region kinds to avoid: `inset`, `status`, `cutout`, `controls`, `accessory`, `fold`. A whole band counts when any of its `kinds` is listed. `[]` avoids nothing |
| `scrollEdges` | `'auto'` | `'avoid'` keeps scrolling edges, `'ignore'` drops them, and `'auto'` uses the [scrolling rules](#scrolling-edges) |
| `avoidUnderlying` | `false` | `SafeAreaView`, `AnimatedSafeAreaView`, and `useSafeAreaStyle`. Also avoid app UI drawn beneath the view |
| `onInsetsChange` | | `SafeAreaView`, `AnimatedSafeAreaView`, and `useSafeAreaStyle`. Called with the view's insets, once measured and whenever they change |
| `scrollable` | | `useSafeAreaInsetsFor` only. `'vertical'` or `'horizontal'` |

Folds aren't avoided by default: a full-width header that spans a book fold shouldn't be squeezed onto one half. Add
`'fold'` to `avoid` for small controls you want off the hinge.

### Staying in sync

The regions follow the system UI as it changes, and every view and hook updates with them:

| Change | How it's noticed |
| --- | --- |
| Rotation, folding and unfolding, Split View, window resizing | Layout, safe-area and trait callbacks |
| The camera area growing or shrinking (Dynamic Island with a Live Activity), the fold becoming active, the inner camera turning on | UIKit's reserved-region change tracking |
| A UIKit bar growing, shrinking, moving, hiding or fading: vertical bar items added or removed, a large title collapsing, a tab bar hidden | Key-value observation of the bar, as soon as the change starts. A bar that keeps changing (a large title collapsing) is reported at most every 0.1 s, and once more when it settles |
| Bars entering or leaving the window on a push, pop or tab switch | The native monitor watches the layers that host screens and bars. When UIKit adds or removes a child, monitors in the same window share a new scan |
| Safe-area views mounting outside scrolling lists | The first mount requests a scan right away. Further requests within 300 ms share one scan at the end of that time |
| Anything that changed while the app was in the background | Re-scan when the scene becomes active |

On iOS each foreground window with an active monitor gets one shared scan per second, even when it
previously had no bars. This catches the first appearance of a bar. Unchanged empty scans skip work in
individual scopes. Observation stops when the last consumer leaves. To pick up changes sooner, call
`refreshSafeAreas()` after your own navigation. On iOS, each scope (and the window) walks the hierarchy at most every
0.1 s however often it's asked: the first time right away, and once more when the 0.1 s is up; what it already knows is
reported straight away.

UIKit bars count as regions wherever they are, not just in the Duo column, so an element under a transparent navigation
bar is pushed below it, and moves as the bar grows or shrinks. An empty navigation bar (no title, no items) doesn't
count when its background is transparent both at rest and when content scrolls under it (its standard and scroll-edge
appearances), as the header `useSystemHeaderItems` sets is; an empty one with a background does. Don't wrap components
that render *inside* a native header (custom `headerRight` content): they overlap the bar on purpose.

## Adopting in an existing app

An app that already handles the top and bottom with `useSafeAreaInsets()` doesn't have to change any of that. Keep
those callers, and let this library handle only the side columns, where the iPhone Duo's status cluster and vertical
bar are. `SafeAreaDefaults` sets defaults (`edges`, `mode`, `tracking`, `scrollEdges`, `avoid`, `spacing`) for a subtree.

```tsx
import { SafeAreaDefaults } from 'react-native-granular-safe-areas';

<SafeAreaDefaults edges={['left', 'right']} tracking="regions" spacing={16}>
  <App />
</SafeAreaDefaults>
```

Every `SafeAreaView`, `AnimatedSafeAreaView` and `useSafeAreaStyle` inside it takes these unless it says otherwise;
nested defaults add to the ones around them. It isn't a provider: it measures nothing. Then:

1. Swap the import of `SafeAreaView` from react-native-safe-area-context for this library's. Its `edges` are still
   respected, so views that pass their own keep behaving as before.
2. Put `SafeAreaView`s (or `useSafeAreaStyle`) on what reaches the side edges: headers, bars, rows, floating buttons.
   Rows in a vertical list with these defaults avoid the whole side column, so they line up.
3. Wrap custom back buttons in `SystemBackButton`.

Elsewhere the side insets are a phone's in landscape (the camera side) and an Android cutout, which these views now
keep clear of as well.

## Previews, tests and debugging

`SafeAreaScope` is optional — never needed at the app root or in native modals. Use it to:

- **simulate a device**: `mock={fixtures.iPhoneDuoOuterPortrait}` lays out for the Duo on any device or in a browser,
  and also updates `react-native-safe-area-context`'s `useSafeAreaInsets()` and `useSafeAreaFrame()` inside the scope
  to match. `fixtures` (exported from `react-native-granular-safe-areas/testing`) has the Duo closed in portrait
  (plain, with native tabs, with a native header) and landscape (camera top or bottom), open in landscape, Split View
  left/right, and portrait, folded like a book, a regular iPhone, an iPad full screen and in a smaller window, and a
  Pixel 10 in portrait and landscape. They were recorded on the simulators and the emulator, except the regular iPhone
  (`iPhone18ProPortrait`) and the Duo's Split View right half (`iPhoneDuoInnerSplitRight`), which are estimates.
- **debug**: `debug` draws the regions over the scope, labelled with their kinds, with a caption saying how many there
  are. Without a scope, render `<SafeAreaDebugOverlay />` from `react-native-granular-safe-areas/diagnostics` last in
  the app's root view. Native sheets and modals are drawn above it; render one in them too.
- **compare**: `refine={false}` keeps every inset band whole, so every view inside behaves like a regular safe area.
- **pause hidden screens**: `active={false}` pauses incoming native metric updates (keeping the last active metrics).
  The scope stops its native metrics monitor while paused or mocked. It refreshes when tracking resumes.
  This controls the provider. Mounted dynamic children can still track movement.
- **set defaults**: `defaults={{ edges: ['left', 'right'], tracking: 'regions' }}` applies `SafeAreaDefaults` for the views
  inside.
- **scope a custom overlay**: views and `useSafeAreaInsetsFor` inside it in React measure relative to it, even where a
  portal or a modal presented from inside it takes them. Views outside it, including other views in the same window,
  keep using the window. Native modals and sheets don't need this.

```tsx
import { SafeAreaScope } from 'react-native-granular-safe-areas';
import { fixtures } from 'react-native-granular-safe-areas/testing';

<SafeAreaScope mock={__DEV__ ? fixtures.iPhoneDuoOuterPortrait : undefined} debug={__DEV__}>
  <App />
</SafeAreaScope>
```

**Tests.** In Jest there's no native side; swap in the mock (which mirrors `.`, `/reanimated`, `/diagnostics`, and
`/testing`), and safe-area-context's own mock:

```ts
// jest.setup.ts
jest.mock('react-native-granular-safe-areas', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-granular-safe-areas/reanimated', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-granular-safe-areas/diagnostics', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-granular-safe-areas/testing', () => require('react-native-granular-safe-areas/jest'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
```

That's all the setup it needs with React Native's Jest preset: `/jest` also ships as CommonJS, so it loads without
adding the package to `transformIgnorePatterns`. The other entry points are ES modules only (`"type": "module"`), which
Jest can't `require`, so mock them all as above. The mock has `/testing`'s geometry, metrics, and fixtures as they are;
its `useGranularSafeAreaStore()` and `useGranularSafeAreaMetrics()` read the mock's store.

By default it's a device with nothing to avoid. To test a layout such as the iPhone Duo's, give it one of `fixtures`,
for a subtree or for the whole test. Metrics of your own show a tab bar only with `tabBarFrame` (and usually
`tabBarEdge`); it isn't inferred from `systemBars`. The recorded fixtures with a tab bar have both. `tabBar.bottom`
needs `bottomBarInset`, which every recorded Duo fixture with a side column has.

```tsx
import { SafeAreaScope } from 'react-native-granular-safe-areas';
import { fixtures, mockSafeAreaMetrics } from 'react-native-granular-safe-areas/jest';

render(
  <SafeAreaScope mock={fixtures.iPhoneDuoOuterPortrait}>
    <TripScreen />
  </SafeAreaScope>
);

// or, for everything rendered from here on:
beforeEach(() => mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait));
afterEach(() => mockSafeAreaMetrics(null));
```

The hooks then return what they would on that device: `useSystemBars`, `useSafeAreaRegions`, `useSafeAreaDevice`,
`useSafeAreaInsetsFor`, and `useSystemHeaderItems` (`useSafeAreaDiagnostics` is a lightweight stand-in whose `checkNow()`
resolves to a passing report for the mocked device). `SafeAreaView`, `AnimatedSafeAreaView`,
`SafeAreaDefaults`, `useSafeAreaStyle`, and `useParentSafeArea` apply the mocked metrics' band insets (`padding`,
`margin`, `offset`, `mode="none"`, `spacing`, function children, and `onInsetsChange`; as on a device, only a view in
`mode="none"` gives its content a style to apply), so layout tests work directly
without a custom `SafeAreaView` mock, and inside `<SafeAreaScope mock>`, `useSafeAreaInsets()` and
`useSafeAreaFrame()` follow the mock too. `SystemBackButton` hides your button where the system would show its own, and
renders a pressable stand-in with the test ID `SystemBackButton` that calls the `onPress` of the screen that would get
it, so `fireEvent.press(screen.getByTestId('SystemBackButton'))` works. The stand-in carries the `icon` you gave it and
the SF Symbol the system would draw as `systemImage` (`'chevron.backward'`, or `'xmark'` for `icon="close"`).

`useSystemHeaderItems` leaves the screen's options alone in the mock, so it needs no navigator. `getSystemHeaderItems()`
returns what the system would show for the most recently mounted screen whose items are shown, or `null` where none
are:

```tsx
import { fixtures, getSystemHeaderItems, mockSafeAreaMetrics } from 'react-native-granular-safe-areas/jest';

mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
render(<TripDetails />);
const { headerRightItems, headerBackVisible } = getSystemHeaderItems()!;
const share = headerRightItems.find((item) => item.label === 'Share')!;
act(() => {
  share.onPress!();
});
expect(onShare).toHaveBeenCalled();
```

The items are the ones the screen passed, with its latest handlers; menus are in them as you wrote them. `onPress`
returns what the handler returns, so an async one can be awaited: `await act(() => share.onPress!())`. Call a
synchronous one in a block, as above: a promise handed to `act` and never awaited leaves it open for the rest of the
file. A screen's items count once its render is committed, and `mockSafeAreaMetrics(null)` forgets the items of every
screen, so a tree a test left mounted doesn't leak into later tests.

Like the real one, the mock `SafeAreaScope` is a view that fills its parent (`flex: 1`) and takes `testID`, `style`,
`onLayout` and the other view props.

The geometry behind the components (`buildRegions`, `safeAreaViewInsets`, `getSystemBars`, `getDeviceInfo`,
`parseMetrics`, `fixtures`, ...) is exported from `react-native-granular-safe-areas/testing`, for tests and tools (and
from `/jest` in Jest). `/testing` also has `useGranularSafeAreaStore()`, which reads the native module, so it loads
where React Native does (an app, or Jest with React Native's preset), not in plain Node.

**Diagnostics and band fallback.** With an older OS or SDK, the library can use whole bands. When the
system bar layout is uncertain, it keeps the affected column reserved and withholds free slots and automatic
back-button placement. Other edges can still use their regions. The library warns once in development.

If the native module is missing, wrap the app in `SafeAreaProvider` for live inset changes on rotation. Without
that provider only the launch insets (or zero) and current dimensions are available. On the web the window
reads the browser's CSS safe-area values. Include `viewport-fit=cover` in the viewport meta tag for edge-to-edge
layouts.

For production monitoring and customer support debugging (e.g. Datadog or Sentry), import `useSafeAreaDiagnostics()`
from `react-native-granular-safe-areas/diagnostics` and call it near the root of your app. It verifies that the native
bridge and visible system bar controls registered properly after mount, structural layout changes and foregrounding.
A failure switches the affected window's live stores to whole bands. Mock scopes keep their fixtures. While
falling back, the hook checks again on metrics changes and at increasing intervals. It restores granular
regions on recovery. Use `onIssue` to receive the structured `SafeAreaDiagnosticReport`.

```tsx
import { useSafeAreaDiagnostics } from 'react-native-granular-safe-areas/diagnostics';
import { DdLogs } from '@datadog/mobile-react-native';

useSafeAreaDiagnostics({
  onIssue: (report) => {
    DdLogs.warn('Granular safe areas unavailable', {
      reason: report.reason,
      summary: report.summary,
      device: report.device,
      failedChecks: report.failedChecks,
      fallbackToBands: report.fallbackToBands,
    });
  },
});
```

You can also inspect raw native state directly with `getDiagnostics()`, verify payloads with
`checkDiagnostics(diagnostics, { metrics })` (returning the same `SafeAreaDiagnosticReport`), and render
`<SafeAreaDebugOverlay />` — all exported from `react-native-granular-safe-areas/diagnostics`. The example app's
**Probe** screen displays `useSafeAreaDevice()`, runs `checkDiagnostics()`, logs the JSON to the Metro terminal, and
can share it.

## Platforms

| Platform | What it knows | Views |
| --- | --- | --- |
| iOS 27.1+ | The status cluster, cameras, the iPhone Duo's vertical bar and its items, UIKit bars anywhere, folds | Native |
| iPadOS 26+ | Regular bands, UIKit bars, and the window controls of a window smaller than the screen | Native |
| Older iOS | Regular bands, plus UIKit bars | Native |
| Android | The camera and the rounded corners of a band made only of the display cutout (a phone in landscape), the window buttons of a caption bar the app draws under (desktop windowing, Android 15+), folds. Bands with the status or navigation bar in them stay whole | Native |
| Web | Regular bands from `env(safe-area-inset-*)`, and recorded devices through `mock` | Measured from JS |

## How it works

The native side reports raw facts about the app's window: the safe-area insets, the `verticalBarEdge` trait, the status
bar frame, UIKit's reserved regions (`UIView.reservedRegions(kind:options:)`), the layout region for a bar on the
vertical bar edge, an iPad window's controls (from the corner-adapted safe area), and the frames of every UIKit bar in
the window, each with the view that draws it. An empty view behind everything in the window follows them; a
`SafeAreaScope` does the same for itself. The JavaScript side turns those facts into regions:

1. Every non-zero inset starts as a full-length band.
2. The band on the vertical bar edge is replaced by a `status` region (from the top down to wherever the status
   cluster ends) and a `controls` region for each bar item in it.
3. Active cameras outside the bands become `cutout` regions, other UIKit bars become `controls` regions, and an
   active fold becomes a `fold` region.

Step 2 happens only when the native side reports where the status cluster ends, and knows every item in the bar.
Otherwise the band stays whole, so a device or configuration the library doesn't understand behaves exactly like a
regular safe area. Metrics from a platform it doesn't know get the bands only.

Without a `SafeAreaScope`, the window is the one React Native's root view is in, the key one when there are several
(several scenes, or several React Native roots in a brownfield app). A window of its own that a toast or overlay
library shows never takes over. With several scenes, give each a `SafeAreaScope` for metrics of its own. The window is
only followed while views or hooks outside any scope use it, and no longer once React Native reloads. iOS reports
frames and insets to 0.01 pt.

What the Duo simulator showed, and the library relies on:

- **The status cluster** is an occlusion region covering the whole cluster (camera, time and signal: 0–174 pt
  closed in portrait, 0–124 pt open in landscape), and the bar layout region starts right below it. The status bar's
  own frame is a 2 pt placeholder when the bar is vertical, so it's ignored.
- **Bar items** are drawn in a floating bar container (`_UIFloatingBarContainerView`, since iOS 26) that covers the
  whole navigation or tab bar controller. Each item group is a glass capsule inside it: the back button, header items,
  the tab bar platter. When a container is found, an empty bar really is empty, so the column is split even on a native
  stack's root screen.
- **Tab bar controllers** keep an empty, full-height `UITabBar` in the column while the tabs are drawn in the platter;
  the library ignores it.
- **Button placement** aligns with the camera at x 418 on the closed Duo in portrait. On the full-screen inner display in
  landscape (`951 × 669`), the tab bar and header items align at x 903. The first slot starts at y 124 with the
  standard status cluster and moves down if the cluster grows. The hinge in the middle distinguishes this layout
  from Split View. Both use vertical controls.

On Android, the native side reports the window's insets broken down by what's in them (the status and navigation
bars, a caption bar, the display cutout), the cutout's camera housings, the window buttons of a caption bar (Android
15+), folds (Jetpack WindowManager) and the display's rounded corners. Bands with the status or navigation bar in them
stay whole: those bars span the edge. A band made only of the display cutout, such as the camera side of a phone in
landscape, becomes the camera housing and the rounded corners at its ends, unless the display curves away along that
edge (a waterfall cutout, reported as `waterfall` in the inset sources): then the band stays whole. A top band made only
of a caption bar the app draws under becomes its window buttons. Without a scope, the window's metrics are in React
Native's own coordinates: with React Native's edge-to-edge flag off, they start below the status bar, as
`getBoundingClientRect()` does, but never past where the app's content starts. What the Pixel 10 emulator showed: in landscape with the camera on the
left, the left band is 54 pt of cutout, with the camera at y 185–227 and 50 pt corners at both ends.

Each `SafeAreaView` is a native view that gets the regions as props. When it's laid out, it works out which app UI is
drawn on top of it (where their branches of the view hierarchy meet, which comes later, or has the higher `zIndex`),
where it can be seen (its clipping ancestors), its position as laid out (React Native's views without the transforms
React Native gives them, UIKit's containers where UIKit has them), and the scroll views around it, and from that how
far each edge must move in to clear what covers it. It applies `offset` itself and reports the insets to JS for
`padding`, `margin` and `none`. Before the first frame, JS measures it once with `getBoundingClientRect()`, from React
Native's layout, and the native view starts from that.

`useSafeAreaInsetsFor` uses the placement you gave it and the scope's regions. It has no host to inspect
for clipping or draw order, so it counts all published accessories. It re-renders only when its insets change. Where there's no native view, `SafeAreaView` measures itself from JS the same way, when it mounts, when its
layout changes and when the regions change.

## Example app

```sh
pnpm install
pnpm example web     # iPhone Duo simulation in the browser
pnpm example ios     # Xcode 27.1 or newer; pick the iPhone Duo simulator in Device Hub
pnpm example android # an emulator with a punch-hole camera, such as a Pixel
```

The example has:

- a trip screen modelled on a real app that broke on the Duo: default rows, region-aware floating controls, dynamic badges
  that spring in, a boarding pass bar with `accessory`, a manual header and the system back button
- a JS bottom sheet, a native form sheet and a full-screen modal, opened from the trip screen: each overlay's footer
  only keeps clear of what covers it
- a trip details screen with floating back and share buttons over a hero picture; on the Duo, UIKit draws them in
  the vertical bar instead, through `useSystemHeaderItems`
- a settings list: rounded rows that clip themselves, kept in line with `spacing`, and a button whose root is a
  `Pressable`, using `useSafeAreaStyle`
- the same trip screen inside native tabs. To test a push that hides the tabs, select **Probe** and tap
  **Open trip without tabs**. On the Duo open in landscape, Back stays below the status cluster. Tap it to
  bring back the tabs in the same column.
- edge markers, a marker every 40 pt down the right edge that shows which ones move as the system UI changes
- moving elements: bands, regions, dynamic and springy pills moved by a Reanimated animation
- native header items you can add and remove, to watch the vertical bar grow and shrink
- the probe

It runs without a scope. Switch between granular, regular-band and no avoidance to compare, and turn on the regions
to see them. In the browser, **Simulate a Live Activity** grows the camera area to show everything following it.

## Related

- [react-native-safe-area-context](https://github.com/appandflow/react-native-safe-area-context): regular insets per
  edge, plus corner-adapted insets since 5.11. This library uses it and re-exports its core drop-ins.
- [react-native-reserved-regions](https://github.com/appandflow/react-native-reserved-regions): raw camera and fold
  frames, without the status bar, system bars, or anything that moves views.
- [@garrettmacmac/react-native-duo](https://github.com/garrettmac/react-native-duo): a full iPhone Duo layout toolkit
  with its own bars and panes.

## License

MIT
