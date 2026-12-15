#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// The UIKit bars where a view is presented, which is expensive to work out: it walks the view hierarchy. `barViews`
/// are the visible UITabBar, UIToolbar and UINavigationBar views, plus the item groups (glass capsules) of the floating
/// bar containers that hold bar items since iOS 26, including the iPhone Duo's vertical bar.
/// `containersVisible` says whether a container that can put bars in the vertical column is showing, and
/// `barItemsKnown` whether each visible navigator has a recognized floating bar container, even an empty one.
@interface GSAWindowBars : NSObject
@property (nonatomic, readonly) NSArray<UIView *> *barViews;
@property (nonatomic, readonly) NSArray<UIView *> *tabBarViews;
/// Layers that host bars and screens. UIKit can swap their children without moving or hiding a known bar.
@property (nonatomic, readonly) NSSet<CALayer *> *barHostLayers;
@property (nonatomic, readonly) BOOL containersVisible;
@property (nonatomic, readonly) BOOL barItemsKnown;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
/// Scans the window `view` is in, every presentation: the main app and any sheets or modals on top of it. Which of
/// them cover a given view is up to that view, from the order they're drawn in.
+ (instancetype)scanForView:(UIView *)view;
@end

/// The raw facts the JS side builds regions from, for `view` and in its coordinate space: size, safe-area insets,
/// vertical bar edge, status bar frame, bar layout region, reserved regions and UIKit bars. Matches
/// `GranularSafeAreaMetrics` in src/types.ts. Nil when the view isn't in a window.
///
/// Pass `barsCache` to reuse a previous bar scan; a nil `*barsCache` is filled in when a scan happens. Frames are
/// always read fresh from the cached bar views, so a cache only goes stale when bars are added or removed.
FOUNDATION_EXTERN NSDictionary *_Nullable GSAMetricsForView(
    UIView *view,
    GSAWindowBars *_Nullable __strong *_Nullable barsCache);

/// Reads the view's reserved regions without using them. Call it from `-updateConstraints`: UIKit tracks the regions
/// read there and runs `-updateConstraints` again when they change, which is how fold and camera changes are observed.
FOUNDATION_EXTERN void GSAObserveReservedRegions(UIView *view);

/// Records hinge capability and status reported by `UIHingeInteraction` (iOS 27.1+) for `window`, so subsequent metric
/// snapshots and diagnostics include it even when `verticalBarEdge` is unset or no fold division is active.
FOUNDATION_EXTERN void GSARecordHingeState(UIWindow *window, BOOL hasHinge, NSString *_Nullable hingeStatus);

/// Whether `navController`'s own visible navigation bar items (in its floating bar container) overlap `slotInWindow`.
/// Ignores tab bar platters and bars belonging to other navigation controllers or presentations.
FOUNDATION_EXTERN BOOL GSANavigationControllerOccupiesSlot(
    UINavigationController *navController,
    CGRect slotInWindow);

/// The window `view` is in, or `view` itself when it's a window.
FOUNDATION_EXTERN UIWindow *_Nullable GSAWindowOf(UIView *view);

/// Everything the native side can see, for every window of the app. For bug reports and for working out new devices.
FOUNDATION_EXTERN NSDictionary *GSADiagnostics(void);

/// Serializes with sorted keys, so equal metrics always produce the same string. Empty string on failure.
FOUNDATION_EXTERN NSString *GSAJSONString(id object);

NS_ASSUME_NONNULL_END
