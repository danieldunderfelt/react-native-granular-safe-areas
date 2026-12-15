#import "GSAMetrics.h"

#import "GSAOwners.h"
#import "GSAWindowObserver.h"

#import <React/RCTViewComponentView.h>
#import <objc/runtime.h>
#import <sys/utsname.h>

#include <unordered_map>

// The iPhone Duo APIs (reserved regions, verticalBarEdge, bar layout regions) ship in the iOS 27.1 SDK. Building with
// an older Xcode compiles them out; the JS side then keeps every inset band whole.
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
#define GSA_HAS_IOS_27_1_SDK 1
#else
#define GSA_HAS_IOS_27_1_SDK 0
#endif

#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000
#define GSA_HAS_IOS_26_SDK 1
#else
#define GSA_HAS_IOS_26_SDK 0
#endif

/// Rounded to a hundredth of a point, far below a pixel, so the rounding errors of converting between coordinate spaces
/// don't make the same metrics serialize differently and be reported again.
static NSNumber *GSANumber(CGFloat value)
{
  if (!isfinite(value)) {
    return @0;
  }
  const CGFloat rounded = round(value * 100) / 100;
  // No negative zero, which serializes as "-0".
  return @(rounded == 0 ? 0 : rounded);
}

static NSDictionary *GSARect(CGRect rect)
{
  return @{
    @"x" : GSANumber(rect.origin.x),
    @"y" : GSANumber(rect.origin.y),
    @"width" : GSANumber(rect.size.width),
    @"height" : GSANumber(rect.size.height),
  };
}

static NSDictionary *GSAInsets(UIEdgeInsets insets)
{
  return @{
    @"top" : GSANumber(insets.top),
    @"right" : GSANumber(insets.right),
    @"bottom" : GSANumber(insets.bottom),
    @"left" : GSANumber(insets.left),
  };
}

UIWindow *_Nullable GSAWindowOf(UIView *view)
{
  return [view isKindOfClass:UIWindow.class] ? (UIWindow *)view : view.window;
}

/// The key of the hinge state `UIHingeInteraction` (iOS 27.1+) reported for a window, which is kept on the window itself,
/// so it goes away with it.
static char GSAHingeStateKey;

static NSDictionary *_Nullable GSAHingeState(UIWindow *window)
{
  return objc_getAssociatedObject(window, &GSAHingeStateKey);
}

void GSARecordHingeState(UIWindow *window, BOOL hasHinge, NSString *_Nullable hingeStatus)
{
  if (window == nil) {
    return;
  }
  NSDictionary *existing = GSAHingeState(window);
  BOOL stickyHasHinge = hasHinge || [existing[@"hasHinge"] boolValue];
  NSMutableDictionary *next = [NSMutableDictionary new];
  next[@"hasHinge"] = @(stickyHasHinge);
  if (hingeStatus.length > 0) {
    next[@"hingeStatus"] = [hingeStatus copy];
  }
  objc_setAssociatedObject(window, &GSAHingeStateKey, [next copy], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static NSString *GSADeviceModel(void)
{
  static NSString *model = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
#if TARGET_OS_SIMULATOR
    NSString *sim = NSProcessInfo.processInfo.environment[@"SIMULATOR_MODEL_IDENTIFIER"];
    if (sim.length > 0) {
      model = sim;
      return;
    }
#endif
    struct utsname systemInfo;
    uname(&systemInfo);
    model = @(systemInfo.machine);
  });
  return model;
}

static NSString *_Nullable GSAVerticalBarEdgeName(UITraitCollection *traits)
{
#if GSA_HAS_IOS_27_1_SDK
  if (@available(iOS 27.1, *)) {
    switch (traits.verticalBarEdge) {
      case UIVerticalBarEdgeLeading:
        return @"leading";
      case UIVerticalBarEdgeTrailing:
        return @"trailing";
      default:
        return nil;
    }
  }
#endif
  return nil;
}

/// The status bar frame in `view`'s coordinates, or nil when it's hidden or not over the window.
static NSValue *_Nullable GSAStatusBarFrame(UIView *view)
{
  UIWindow *window = GSAWindowOf(view);
  UIWindowScene *scene = window.windowScene;
  UIStatusBarManager *manager = scene.statusBarManager;
  if (manager == nil || manager.isStatusBarHidden || CGRectIsEmpty(manager.statusBarFrame)) {
    return nil;
  }
  // The status bar runs along the top of the screen. For an iPad window that doesn't fill the screen, UIKit reports
  // it at the top of the window as if the window were the screen, so it's clipped to where the window really is.
  UIScreen *screen = scene.screen;
  if (screen != nil) {
    CGRect bar = [screen.coordinateSpace convertRect:manager.statusBarFrame fromCoordinateSpace:scene.coordinateSpace];
    CGRect windowInScreen = [window convertRect:window.bounds toCoordinateSpace:screen.coordinateSpace];
    if (!CGRectEqualToRect(windowInScreen, screen.bounds)) {
      bar = CGRectIntersection(
          CGRectMake(0, 0, CGRectGetWidth(screen.bounds), CGRectGetHeight(manager.statusBarFrame)), windowInScreen);
      if (CGRectIsEmpty(bar)) {
        return nil;
      }
    }
    return [NSValue valueWithCGRect:[view convertRect:bar fromCoordinateSpace:screen.coordinateSpace]];
  }
  return [NSValue valueWithCGRect:[view convertRect:manager.statusBarFrame fromCoordinateSpace:scene.coordinateSpace]];
}

#if GSA_HAS_IOS_26_SDK
/// The window controls (close, minimize, arrange) of an iPad window that doesn't fill the screen, in `view`'s
/// coordinates, with the system's margins around them, or nil. UIKit only tells where they are through the
/// corner-adapted safe area: a header level with them has to start past them (the horizontal adaptation), anything
/// beside them below them (the vertical one). The display's and the window's rounded corners adapt it too, but
/// evenly on both sides, so only a top corner that sticks out further than the other one holds controls.
API_AVAILABLE(ios(26.0))
static NSDictionary *_Nullable GSAWindowControls(UIView *view, UIEdgeInsets insets)
{
  if (view.traitCollection.userInterfaceIdiom != UIUserInterfaceIdiomPad) {
    return nil;
  }
  UIEdgeInsets vertical = [view
      edgeInsetsForLayoutRegion:[UIViewLayoutRegion
                                    safeAreaLayoutRegionWithCornerAdaptation:UIViewLayoutRegionAdaptivityAxisVertical]];
  UIEdgeInsets horizontal = [view
      edgeInsetsForLayoutRegion:[UIViewLayoutRegion
                                    safeAreaLayoutRegionWithCornerAdaptation:UIViewLayoutRegionAdaptivityAxisHorizontal]];
  CGFloat left = horizontal.left - insets.left;
  CGFloat right = horizontal.right - insets.right;
  if (vertical.top <= insets.top + 1 || fabs(left - right) <= 1) {
    return nil;
  }
  CGFloat width = left > right ? horizontal.left : horizontal.right;
  CGFloat x = left > right ? 0 : view.bounds.size.width - width;
  return GSARect(CGRectMake(x, 0, width, vertical.top));
}
#endif

/// Standard UIKit bars, plus private vertical bar containers matched by name. The Phase 0 probe output decides
/// whether the name match is needed; see `viewsNearEdges` in the diagnostics.
static BOOL GSAIsBarView(UIView *view)
{
  return [view isKindOfClass:UITabBar.class] || [view isKindOfClass:UIToolbar.class] ||
      [view isKindOfClass:UINavigationBar.class];
}

/// Answers a question about the name of a class once per class, in `answers`: class names don't change, the questions
/// are asked about every view in the window, and `NSStringFromClass` makes a new string every time. Main thread only.
static BOOL GSAClassNameMatches(
    Class cls,
    std::unordered_map<const void *, bool> *answers,
    BOOL (^matches)(NSString *name))
{
  const void *key = (__bridge const void *)cls;
  const auto found = answers->find(key);
  if (found != answers->end()) {
    return found->second;
  }
  const bool answer = matches(NSStringFromClass(cls));
  answers->emplace(key, answer);
  return answer;
}

/// Since iOS 26, UINavigationController and UITabBarController draw their bar items in a floating bar container
/// (`_UIFloatingBarContainerView`): a transparent view covering the whole controller, with one glass capsule per item
/// group wherever the system puts it. On the iPhone Duo that is the vertical bar: the back button under the status
/// cluster, header items below it, the tab bar platter at the bottom. Verified on the iOS 27.2 Duo simulator.
static BOOL GSAIsFloatingBarContainer(UIView *view)
{
  static auto *answers = new std::unordered_map<const void *, bool>();
  return GSAClassNameMatches(view.class, answers, ^BOOL(NSString *name) {
    return [name isEqualToString:@"_UIFloatingBarContainerView"];
  });
}

/// The item groups in a floating bar container: its outermost descendants that are smaller than the container. The
/// views above them are wrappers that either cover the whole container or have no size at all.
static BOOL GSACollectFloatingBarItems(UIView *view, UIView *container, NSMutableArray<UIView *> *items, NSUInteger depth)
{
  if (depth > 32) {
    return NO;
  }
  BOOL complete = YES;
  CGSize containerSize = container.bounds.size;
  if ((containerSize.width <= 1 || containerSize.height <= 1) && container.window != nil) {
    containerSize = container.window.bounds.size;
  }
  for (UIView *subview in view.subviews) {
    if (subview.hidden || subview.alpha < 0.01) {
      continue;
    }
    CGRect frame = [container convertRect:subview.bounds fromView:subview];
    BOOL wrapper = CGRectIsEmpty(frame) ||
        (containerSize.width > 1 && containerSize.height > 1 && frame.size.width >= containerSize.width - 1 &&
         frame.size.height >= containerSize.height - 1);
    if (wrapper) {
      if (!GSACollectFloatingBarItems(subview, container, items, depth + 1)) {
        complete = NO;
      }
    } else {
      [items addObject:subview];
    }
  }
  return complete;
}

/// The visible bars in `view`'s subtree: UIKit bars, and the item groups of floating bar containers. Bars are leaves:
/// their insides aren't scanned.
static void GSACollectBars(
    UIView *view,
    NSMutableArray<UIView *> *bars,
    NSUInteger depth,
    NSHashTable<UIView *> *recognized)
{
  if (view.hidden || view.alpha < 0.01 || depth > 256) {
    return;
  }
  if (GSAIsBarView(view)) {
    [bars addObject:view];
    return;
  }
  if (GSAIsFloatingBarContainer(view)) {
    if (GSACollectFloatingBarItems(view, view, bars, 0)) {
      [recognized addObject:view];
    }
    return;
  }
  for (UIView *subview in view.subviews) {
    GSACollectBars(subview, bars, depth + 1, recognized);
  }
}

/// Whether `view` and every ancestor are shown. A cached bar can be hidden through an ancestor later. Reads the
/// layers, which is also what the provider observes, so a change that only touches the layer counts too.
static BOOL GSAIsVisible(UIView *view)
{
  return !CGRectIsNull(GSAVisibleFrame(view));
}

/// Whether `view` or a nearby descendant is a UIKit tab bar or tab bar platter (used to tell where UIKit actually
/// placed the tab bar when a floating bar container is present).
static BOOL GSAHasTabBarClass(UIView *view, NSUInteger depth)
{
  if (depth > 8) {
    return NO;
  }
  if ([view isKindOfClass:UITabBar.class]) {
    return YES;
  }
  static auto *answers = new std::unordered_map<const void *, bool>();
  if (GSAClassNameMatches(view.class, answers, ^BOOL(NSString *name) {
        return [name isEqualToString:@"_UITabBarPlatterView"] || [name isEqualToString:@"_UITabBarItemPlatterView"] ||
            [name isEqualToString:@"_UITabButton"];
      })) {
    return YES;
  }
  for (UIView *subview in view.subviews) {
    if (subview.hidden || subview.alpha < 0.01) {
      continue;
    }
    if (GSAHasTabBarClass(subview, depth + 1)) {
      return YES;
    }
  }
  return NO;
}

/// The floating bar containers of the controller whose view is `view`: among the controller's own UIKit views, next to
/// the views of its children. A child's view (a screen, or a nested navigation or tab bar controller) holds that
/// child's content, React Native's included, and any floating bar container in it belongs to another controller.
static void GSACollectOwnFloatingContainers(
    UIView *view,
    NSHashTable<UIView *> *containers,
    NSUInteger depth)
{
  if (view.hidden || view.alpha < 0.01 || depth > 64) {
    return;
  }
  if (GSAIsFloatingBarContainer(view)) {
    [containers addObject:view];
    return;
  }
  if (depth > 0 && [view.nextResponder isKindOfClass:UIViewController.class]) {
    return;
  }
  for (UIView *subview in view.subviews) {
    GSACollectOwnFloatingContainers(subview, containers, depth + 1);
  }
}

/// `controller`'s floating bar containers, found once per turn of the run loop: every system back button asks several
/// times after each mounting transaction. Held weakly, so a controller or container that's gone isn't kept.
static NSArray<UIView *> *GSAOwnFloatingContainers(UIViewController *controller)
{
  static NSMapTable<UIViewController *, NSHashTable<UIView *> *> *found;
  static NSUInteger foundTurn;
  const NSUInteger turn = GSARunLoopTurn();
  if (found == nil || turn != foundTurn) {
    found = [NSMapTable weakToStrongObjectsMapTable];
    foundTurn = turn;
  }
  NSHashTable<UIView *> *containers = [found objectForKey:controller];
  if (containers == nil) {
    containers = [NSHashTable weakObjectsHashTable];
    GSACollectOwnFloatingContainers(controller.view, containers, 0);
    [found setObject:containers forKey:controller];
  }
  return containers.allObjects;
}

/// A bar can leave with any of its wrappers. Watch the parents up to the window, sharing common paths.
static void GSACollectBarHosts(UIView *host, NSMutableSet<CALayer *> *hosts)
{
  for (; host != nil; host = host.superview) {
    if ([hosts containsObject:host.layer]) {
      break;
    }
    [hosts addObject:host.layer];
  }
}

/// Every visible navigator must have its own recognized container. A platter in another presentation cannot
/// establish that UIKit exposed this controller's controls, or that its vertical bar is just a placeholder.
static void GSACheckControllers(
    UIViewController *controller,
    NSHashTable<UIView *> *recognized,
    NSHashTable<UIView *> *placeholders,
    NSMutableSet<CALayer *> *hosts,
    BOOL *visible,
    BOOL *known,
    NSUInteger depth)
{
  if (!controller.isViewLoaded || controller.view.window == nil) {
    return;
  }
  if (depth > 32) {
    *visible = YES;
    *known = NO;
    return;
  }
  UITabBarController *tabs = [controller isKindOfClass:UITabBarController.class] ? (UITabBarController *)controller : nil;
  UINavigationController *nav =
      [controller isKindOfClass:UINavigationController.class] ? (UINavigationController *)controller : nil;
  if (nav != nil || tabs != nil || controller.parentViewController == nil) {
    GSACollectBarHosts(controller.view, hosts);
  }
  if ((tabs != nil || (nav != nil && (!nav.isNavigationBarHidden || !nav.isToolbarHidden))) &&
      GSAIsVisible(controller.view)) {
    *visible = YES;
    NSArray<UIView *> *containers = GSAOwnFloatingContainers(controller);
    BOOL complete = containers.count > 0;
    for (UIView *container in containers) {
      if (![recognized containsObject:container]) {
        complete = NO;
      }
    }
    if (!complete) {
      *known = NO;
    } else {
      UIView *standard = tabs != nil ? tabs.tabBar : nav.toolbar;
      if (standard != nil && standard.bounds.size.height > standard.bounds.size.width) {
        [placeholders addObject:standard];
      }
    }
  }
  for (UIViewController *child in controller.childViewControllers) {
    // Keep watching where UIKit inserts screens even on a pushed screen with no visible bars. A pop can bring
    // the tabs back without mounting any React views. Start above the content so rows and buttons don't rescan.
    if ((nav != nil || tabs != nil) && child.viewIfLoaded.window != nil) {
      GSACollectBarHosts(child.view.superview, hosts);
    }
    GSACheckControllers(child, recognized, placeholders, hosts, visible, known, depth + 1);
  }
}

BOOL GSANavigationControllerOccupiesSlot(UINavigationController *navController, CGRect slotInWindow)
{
  UIView *navView = navController.viewIfLoaded;
  UIWindow *window = navView.window;
  if (window == nil || navController.isNavigationBarHidden || CGRectIsEmpty(slotInWindow)) {
    return NO;
  }
  NSArray<UIView *> *containers = GSAOwnFloatingContainers(navController);
  NSMutableArray<UIView *> *items = [NSMutableArray new];
  for (UIView *container in containers) {
    GSACollectFloatingBarItems(container, container, items, 0);
  }
  for (UIView *item in items) {
    if (!GSAIsVisible(item) || GSAHasTabBarClass(item, 0)) {
      continue;
    }
    const CGRect frame = [item convertRect:item.bounds toView:window];
    if (CGRectIntersectsRect(frame, slotInWindow)) {
      return YES;
    }
  }
  return NO;
}

/// The width of the vertical bar column on the iPhone Duo when the window's side inset is 0 (inner display, left Split
/// View, where there is no status cluster in the leading column).
static const CGFloat GSADefaultVerticalBarExtent = 84;

/// Whether `view` or a descendant inside a `UINavigationBar` draws visible inline content (a control or a non-empty
/// label). Used to distinguish an empty, transparent header (`useSystemHeaderItems`) whose items UIKit hoisted into
/// `_UIFloatingBarContainerView` from a real navigation bar that owns the top strip.
static BOOL GSANavigationBarHasVisibleInlineContent(UIView *view, NSUInteger depth)
{
  if (depth > 12 || view.hidden || view.alpha < 0.01 || CGRectIsEmpty(view.bounds)) {
    return NO;
  }
  if ([view isKindOfClass:UIControl.class]) {
    return YES;
  }
  if ([view isKindOfClass:UILabel.class]) {
    UILabel *label = (UILabel *)view;
    if (label.text.length > 0 || label.attributedText.length > 0) {
      return YES;
    }
  }
  for (UIView *subview in view.subviews) {
    if (GSANavigationBarHasVisibleInlineContent(subview, depth + 1)) {
      return YES;
    }
  }
  return NO;
}

static BOOL GSAIsTransparentBarColor(UIColor *_Nullable color)
{
  if (color == nil) {
    return YES;
  }
  CGFloat alpha = 0;
  if ([color getRed:nil green:nil blue:nil alpha:&alpha]) {
    return alpha < 0.01;
  }
  return [color isEqual:UIColor.clearColor];
}

static BOOL GSAIsTransparentNavAppearance(UINavigationBarAppearance *_Nullable appearance)
{
  if (appearance == nil) {
    return NO;
  }
  if (appearance.backgroundEffect != nil || appearance.backgroundImage != nil) {
    return NO;
  }
  return GSAIsTransparentBarColor(appearance.backgroundColor);
}

/// Whether `bar` is transparent whichever appearance it shows, which UIKit doesn't say: the scroll-edge appearance
/// while the content beneath it is scrolled to its top edge, the standard one otherwise, and their compact versions in
/// a compact height. The top navigation item's appearances come before the bar's (that's where react-native-screens
/// puts them), and without a scroll-edge appearance UIKit shows the standard one with a transparent background.
static BOOL GSAIsTransparentNavigationBar(UINavigationBar *bar)
{
  UINavigationItem *item = bar.topItem;
  UINavigationBarAppearance *standard = item.standardAppearance ?: bar.standardAppearance;
  UINavigationBarAppearance *scrollEdge = item.scrollEdgeAppearance ?: bar.scrollEdgeAppearance;
  if (bar.traitCollection.verticalSizeClass == UIUserInterfaceSizeClassCompact) {
    standard = item.compactAppearance ?: bar.compactAppearance ?: standard;
    scrollEdge = item.compactScrollEdgeAppearance ?: bar.compactScrollEdgeAppearance ?: scrollEdge;
  }
  return GSAIsTransparentNavAppearance(standard) && (scrollEdge == nil || GSAIsTransparentNavAppearance(scrollEdge));
}

/// Whether `bar` is a transparent `UINavigationBar` with no visible title, background, or inline controls — for
/// example the empty native header set by `useSystemHeaderItems` on iPhone Duo so UIKit places the back button and
/// header items in the vertical bar. Ignoring it prevents top-edge `SafeAreaView`s from adding phantom top padding.
static BOOL GSAIsEmptyTransparentNavigationBar(UIView *bar)
{
  if (![bar isKindOfClass:UINavigationBar.class]) {
    return NO;
  }
  UINavigationBar *navBar = (UINavigationBar *)bar;
  if (!GSAIsTransparentNavigationBar(navBar)) {
    return NO;
  }
  UINavigationItem *item = navBar.topItem;
  if (item != nil) {
    if (item.title.length > 0 || item.titleView != nil || item.prompt.length > 0 || item.searchController != nil) {
      return NO;
    }
#if GSA_HAS_IOS_26_SDK
    if (@available(iOS 26.0, *)) {
      if (item.subtitle.length > 0) {
        return NO;
      }
    }
#endif
  }
  for (UIView *subview in navBar.subviews) {
    if (GSANavigationBarHasVisibleInlineContent(subview, 0)) {
      return NO;
    }
  }
  return YES;
}

/// Whether `view` reaches the physical edge that holds the system's vertical bars (or is the window itself). A centered
/// subview that does not reach that edge should not claim an inset-less vertical bar column.
static BOOL GSAViewTouchesVerticalBarEdge(UIView *view, UIWindow *window, NSString *barEdge)
{
  if (view == window) {
    return YES;
  }
  CGRect frameInWindow = [view convertRect:view.bounds toView:window];
  BOOL rtl = view.effectiveUserInterfaceLayoutDirection == UIUserInterfaceLayoutDirectionRightToLeft;
  BOOL rightSide = [barEdge isEqualToString:@"trailing"] != rtl;
  return rightSide ? (CGRectGetMaxX(frameInWindow) >= CGRectGetWidth(window.bounds) - 1)
                   : (CGRectGetMinX(frameInWindow) <= 1);
}

/// Fallback for `verticalBarEdge` when `view.traitCollection` leaves it unset inside a split view's inspector column
/// (a UIKit iOS 27.1 quirk) even though the vertical bar overlaps that edge. Respects presented modals/sheets and any
/// controller that opted out via `preferredVerticalBarBehavior == UIVerticalBarBehaviorDisabled`.
static NSString *_Nullable GSARootVerticalBarEdgeFallback(UIView *view, UIWindow *window)
{
#if GSA_HAS_IOS_27_1_SDK
  if (@available(iOS 27.1, *)) {
    UIViewController *root = window.rootViewController;
    if (root == nil) {
      return nil;
    }
    NSString *rootBarEdge = GSAVerticalBarEdgeName(root.traitCollection);
    if (rootBarEdge == nil || !GSAViewTouchesVerticalBarEdge(view, window, rootBarEdge)) {
      return nil;
    }
    UIResponder *responder = view;
    while (responder != nil && ![responder isKindOfClass:UIViewController.class]) {
      responder = responder.nextResponder;
    }
    UIViewController *controller = (UIViewController *)responder;
    if (controller == nil) {
      return view == window ? rootBarEdge : nil;
    }
    BOOL reachedRoot = NO;
    for (UIViewController *current = controller; current != nil; current = current.parentViewController) {
      if (current.preferredVerticalBarBehavior == UIVerticalBarBehaviorDisabled) {
        return nil;
      }
      if (current == root) {
        reachedRoot = YES;
        break;
      }
    }
    return reachedRoot ? rootBarEdge : nil;
  }
#endif
  return nil;
}

/// Records the physical edge and frame of a visible UITabBar or floating tab platter in `view`'s coordinates.
static void GSAAddTabBarInfo(
    UIView *view,
    UIWindow *window,
    GSAWindowBars *windowBars,
    UIEdgeInsets insets,
    NSString *_Nullable barEdge,
    NSMutableDictionary *metrics)
{
  // Only UIKit can tell a tab bar from a toolbar or a group of header items. Report its absence explicitly.
  metrics[@"tabBarFrame"] = NSNull.null;
  const CGSize size = view.bounds.size;
  if (size.width <= 0 || size.height <= 0) {
    return;
  }
  BOOL hasSideColumn = NO;
  BOOL columnOnRight = NO;
  CGFloat columnWidth = 0;
  if (barEdge != nil) {
    BOOL rtl = view.effectiveUserInterfaceLayoutDirection == UIUserInterfaceLayoutDirectionRightToLeft;
    BOOL rightSide = [barEdge isEqualToString:@"trailing"] != rtl;
    CGFloat mapped = rightSide ? insets.right : insets.left;
    CGFloat other = rightSide ? insets.left : insets.right;
    if (mapped <= 0 && other > 0) {
      rightSide = !rightSide;
      mapped = other;
    }
    if (mapped > 0) {
      hasSideColumn = YES;
      columnOnRight = rightSide;
      columnWidth = mapped;
    } else if (GSAViewTouchesVerticalBarEdge(view, window, barEdge)) {
      hasSideColumn = YES;
      columnOnRight = rightSide;
      columnWidth = MIN(size.width, GSADefaultVerticalBarExtent);
    }
  }

  for (UIView *bar in windowBars.tabBarViews) {
    if (bar.window != window || !GSAIsVisible(bar)) {
      continue;
    }
    CGRect frame = [view convertRect:bar.bounds fromView:bar];
    if (CGRectIsEmpty(frame) || !CGRectIntersectsRect(frame, view.bounds)) {
      continue;
    }
    const CGFloat midX = CGRectGetMidX(frame);
    const CGFloat midY = CGRectGetMidY(frame);
    NSString *edge = nil;
    if (hasSideColumn && frame.size.width <= columnWidth + 1) {
      if (!columnOnRight && midX <= columnWidth) {
        edge = @"left";
      } else if (columnOnRight && midX >= size.width - columnWidth) {
        edge = @"right";
      }
    }
    if (edge == nil) {
      if (frame.size.height > frame.size.width) {
        edge = midX <= size.width / 2 ? @"left" : @"right";
      } else {
        edge = midY <= size.height / 2 ? @"top" : @"bottom";
      }
    }
    metrics[@"tabBarEdge"] = edge;
    metrics[@"tabBarFrame"] = GSARect(frame);
    if (hasSideColumn && [edge isEqualToString:@"bottom"]) {
      // During a swipe back UIKit lays out the incoming tabs horizontally until their screen reaches the column.
      // They are visible, but their temporary placement doesn't describe the outgoing screen's header.
      id<UIViewControllerTransitionCoordinator> transition = GSATransitionCoordinator(bar);
      if (transition.initiallyInteractive && !GSAIsSizeTransition(transition)) {
        metrics[@"tabBarInTransition"] = @YES;
      }
    }
    return;
  }
}

@implementation GSAWindowBars

- (instancetype)initWithBarViews:(NSArray<UIView *> *)barViews
                     tabBarViews:(NSArray<UIView *> *)tabBarViews
                   barHostLayers:(NSSet<CALayer *> *)barHostLayers
               containersVisible:(BOOL)containersVisible
                   barItemsKnown:(BOOL)barItemsKnown
{
  if (self = [super init]) {
    _barViews = barViews;
    _tabBarViews = tabBarViews;
    _barHostLayers = barHostLayers;
    _containersVisible = containersVisible;
    _barItemsKnown = barItemsKnown;
  }
  return self;
}

+ (instancetype)scanForView:(UIView *)view
{
  // Every presentation in the window: each view decides for itself which bars are drawn on top of it, so a sheet's
  // content ignores the bars of the screen it covers, and the screen's content avoids the sheet's.
  UIWindow *window = GSAWindowOf(view);
  NSMutableArray<UIView *> *bars = [NSMutableArray new];
  NSHashTable<UIView *> *recognized = [NSHashTable weakObjectsHashTable];
  if (window != nil) {
    GSACollectBars(window, bars, 0, recognized);
  }
  NSHashTable<UIView *> *placeholders = [NSHashTable weakObjectsHashTable];
  NSMutableSet<CALayer *> *hosts = [NSMutableSet new];
  BOOL containersVisible = NO;
  BOOL known = recognized.count > 0;
  for (UIViewController *controller = window.rootViewController; controller != nil;
       controller = controller.presentedViewController) {
    GSACheckControllers(controller, recognized, placeholders, hosts, &containersVisible, &known, 0);
  }
  // Empty transparent navigation bars own no top strip, even on a phone without floating bar containers.
  NSIndexSet *empty = [bars indexesOfObjectsPassingTest:^BOOL(UIView *bar, NSUInteger index, BOOL *stop) {
    return [placeholders containsObject:bar] || GSAIsEmptyTransparentNavigationBar(bar);
  }];
  [bars removeObjectsAtIndexes:empty];
  // Prefer floating tab platters, falling back to remaining UITabBar views.
  NSMutableArray<UIView *> *floatingTabBars = [NSMutableArray new];
  NSMutableArray<UIView *> *uiTabBars = [NSMutableArray new];
  for (UIView *bar in bars) {
    GSACollectBarHosts(bar.superview, hosts);
    if ([bar isKindOfClass:UITabBar.class]) {
      [uiTabBars addObject:bar];
    } else if (!GSAIsBarView(bar) && GSAHasTabBarClass(bar, 0)) {
      [floatingTabBars addObject:bar];
    }
  }
  NSMutableArray<UIView *> *tabBarViews = [NSMutableArray arrayWithArray:floatingTabBars];
  [tabBarViews addObjectsFromArray:uiTabBars];
  return [[self alloc] initWithBarViews:bars
                            tabBarViews:tabBarViews
                          barHostLayers:hosts
                      containersVisible:containersVisible
                          barItemsKnown:known];
}

@end

#if GSA_HAS_IOS_27_1_SDK
API_AVAILABLE(ios(27.1))
static NSArray<NSDictionary *> *GSAReservedRegions(UIView *view, UIViewReservedRegionKind *kind, BOOL details)
{
  NSMutableArray<NSDictionary *> *regions = [NSMutableArray new];
  for (UIViewReservedRegion *region in [view reservedRegionsOfKind:kind
                                                           options:UIViewReservedRegionQueryOptionsIncludeInactive]) {
    NSMutableDictionary *entry = [GSARect(region.frame) mutableCopy];
    entry[@"active"] = @(region.isActive);
    if (details) {
      entry[@"margins"] = GSAInsets(region.margins);
      entry[@"identifier"] = region.identifier.description ?: @"";
    }
    [regions addObject:entry];
  }
  return regions;
}

API_AVAILABLE(ios(27.1))
static UIEdgeInsets GSABarRegionInsets(UIView *view, NSString *barEdge, CGFloat extent)
{
  NSDirectionalRectEdge edge =
      [barEdge isEqualToString:@"leading"] ? NSDirectionalRectEdgeLeading : NSDirectionalRectEdgeTrailing;
  return [view edgeInsetsForLayoutRegion:[UIViewLayoutRegion layoutRegionForBarOnDirectionalEdge:edge extent:extent]];
}
#endif

void GSAObserveReservedRegions(UIView *view)
{
#if GSA_HAS_IOS_27_1_SDK
  if (@available(iOS 27.1, *)) {
    [view reservedRegionsOfKind:[UIViewReservedRegionKind occlusionRegionKind]
                        options:UIViewReservedRegionQueryOptionsIncludeInactive];
    [view reservedRegionsOfKind:[UIViewReservedRegionKind divisionRegionKind]
                        options:UIViewReservedRegionQueryOptionsIncludeInactive];
  }
#endif
}

/// An opaque token that persists across attachments and reveals no address or scene identifier.
static NSString *GSAWindowId(UIWindow *window)
{
  static char key;
  NSString *token = objc_getAssociatedObject(window, &key);
  if (token == nil) {
    token = NSUUID.UUID.UUIDString;
    objc_setAssociatedObject(window, &key, token, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  return token;
}

NSDictionary *_Nullable GSAMetricsForView(UIView *view, GSAWindowBars *_Nullable __strong *_Nullable barsCache)
{
  UIWindow *window = GSAWindowOf(view);
  if (window == nil) {
    return nil;
  }

  UIEdgeInsets insets = view.safeAreaInsets;
  NSString *barEdge = GSAVerticalBarEdgeName(view.traitCollection);
  if (barEdge == nil) {
    barEdge = GSARootVerticalBarEdgeFallback(view, window);
  }
  // A subview that doesn't reach the vertical bar edge and has no side safe-area inset has no vertical bar inside it.
  if (barEdge != nil && insets.left <= 0 && insets.right <= 0 &&
      !GSAViewTouchesVerticalBarEdge(view, window, barEdge)) {
    barEdge = nil;
  }
  NSMutableDictionary *metrics = [@{
    @"platform" : @"ios",
    @"windowId" : GSAWindowId(window),
    @"width" : GSANumber(view.bounds.size.width),
    @"height" : GSANumber(view.bounds.size.height),
    @"insets" : GSAInsets(insets),
    @"verticalBarEdge" : barEdge ?: NSNull.null,
    @"layoutDirection" : view.effectiveUserInterfaceLayoutDirection == UIUserInterfaceLayoutDirectionRightToLeft
        ? @"rtl"
        : @"ltr",
    @"statusBar" : NSNull.null,
    @"barRegionInsets" : NSNull.null,
    @"occlusions" : @[],
    @"divisions" : @[],
    @"systemBars" : @[],
    @"barContainersVisible" : @NO,
    @"barItemsKnown" : @NO,
    @"reservedRegionsSupported" : @NO,
  } mutableCopy];

  // Where UIKit puts a tab bar: at the top of an iPad window of regular width, at the bottom otherwise (or in the vertical
  // bar, which `verticalBarEdge` tells).
  UITraitCollection *traits = view.traitCollection;
  metrics[@"idiom"] = traits.userInterfaceIdiom == UIUserInterfaceIdiomPad ? @"pad" : @"phone";
  metrics[@"horizontalSizeClass"] =
      traits.horizontalSizeClass == UIUserInterfaceSizeClassRegular ? @"regular" : @"compact";
  metrics[@"deviceModel"] = GSADeviceModel();
  metrics[@"systemVersion"] = UIDevice.currentDevice.systemVersion;

  NSValue *statusBar = GSAStatusBarFrame(view);
  if (statusBar != nil) {
    metrics[@"statusBar"] = GSARect(statusBar.CGRectValue);
  }

#if GSA_HAS_IOS_26_SDK
  if (@available(iOS 26.0, *)) {
    NSDictionary *windowControls = GSAWindowControls(view, insets);
    if (windowControls != nil) {
      metrics[@"windowControls"] = windowControls;
    }
  }
#endif

#if GSA_HAS_IOS_27_1_SDK
  if (@available(iOS 27.1, *)) {
    metrics[@"reservedRegionsSupported"] = @YES;
    metrics[@"occlusions"] = GSAReservedRegions(view, [UIViewReservedRegionKind occlusionRegionKind], NO);
    metrics[@"divisions"] = GSAReservedRegions(view, [UIViewReservedRegionKind divisionRegionKind], NO);

    // Where UIKit floats a 48 pt bottom bar level with its tab bar (on iPhone Duo this sits below the 34 pt home
    // indicator safe area; sheets report 0).
    CGFloat bottomBarInset =
        [view edgeInsetsForLayoutRegion:[UIViewLayoutRegion layoutRegionForBarOnEdge:UIRectEdgeBottom extent:48]].bottom;
    if (bottomBarInset > 0) {
      metrics[@"bottomBarInset"] = GSANumber(bottomBarInset);
    }

    if (barEdge != nil) {
      // The bar column's width is the side inset when a status cluster occupies it, or the default 84 pt column when
      // the window's side inset is 0 (inner display, left Split View); which side is resolved on the JS side.
      CGFloat extent = MAX(insets.left, insets.right);
      if (extent <= 0) {
        extent = GSADefaultVerticalBarExtent;
      }
      metrics[@"barRegionInsets"] = GSAInsets(GSABarRegionInsets(view, barEdge, extent));
    } else if (insets.top > 0) {
      // Where UIKit centers a 48 pt top bar in the top safe-area band (e.g. iPhone Duo inner portrait, where the
      // status cluster sits in one corner and top-bar controls align with its midline).
      metrics[@"topBarRegionInsets"] = GSAInsets(
          [view edgeInsetsForLayoutRegion:[UIViewLayoutRegion layoutRegionForBarOnEdge:UIRectEdgeTop extent:48]]);
    }
  }
#endif

  NSDictionary *hingeState = GSAHingeState(window);
  if (hingeState != nil) {
    if ([hingeState[@"hasHinge"] boolValue]) {
      metrics[@"hasHinge"] = @YES;
    }
    NSString *hingeStatus = hingeState[@"hingeStatus"];
    if (hingeStatus.length > 0) {
      metrics[@"hingeStatus"] = hingeStatus;
    }
  }

  GSAWindowBars *windowBars = barsCache != nil ? *barsCache : nil;
  if (windowBars == nil) {
    windowBars = [GSAWindowBars scanForView:view];
    if (barsCache != nil) {
      *barsCache = windowBars;
    }
  }
  NSMutableArray<NSDictionary *> *systemBars = [NSMutableArray new];
  for (UIView *bar in windowBars.barViews) {
    const CGRect frame = bar.window == window ? GSAVisibleFrame(bar) : CGRectNull;
    if (!CGRectIsNull(frame)) {
      NSMutableDictionary *entry = [GSARect([view convertRect:frame fromView:window]) mutableCopy];
      // Which view draws it, so each view can tell whether the bar is drawn on top of it.
      entry[@"owner"] = @(GSAOwnerIdForView(bar));
      [systemBars addObject:entry];
    }
  }
  metrics[@"systemBars"] = systemBars;
  metrics[@"barContainersVisible"] = @(windowBars.containersVisible);
  metrics[@"barItemsKnown"] = @(windowBars.barItemsKnown);
  GSAAddTabBarInfo(view, window, windowBars, insets, barEdge, metrics);

  return metrics;
}

NSString *GSAJSONString(id object)
{
  if (![NSJSONSerialization isValidJSONObject:object]) {
    return @"";
  }
  NSData *data = [NSJSONSerialization dataWithJSONObject:object options:NSJSONWritingSortedKeys error:nil];
  return data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : @"";
}

#pragma mark - Diagnostics

static NSArray<NSString *> *GSAClassChain(UIView *view)
{
  NSMutableArray<NSString *> *chain = [NSMutableArray new];
  for (Class cls = view.class; cls != nil && cls != UIView.class && chain.count < 6; cls = [cls superclass]) {
    [chain addObject:NSStringFromClass(cls)];
  }
  return chain;
}

/// UIKit views (not React components) that overlap either side column. This is where the probe looks for the
/// vertical bars' real classes and frames.
static void GSACollectEdgeViews(
    UIView *view,
    CGRect leftStrip,
    CGRect rightStrip,
    NSMutableArray<NSDictionary *> *out,
    NSUInteger depth)
{
  if (view.hidden || depth > 256 || out.count >= 400) {
    return;
  }
  CGRect frame = [view convertRect:view.bounds toView:nil];
  // Not `conformsToProtocol:RCTComponentViewProtocol`: React Native adds that protocol to every UIView in a category.
  BOOL isReact = [view isKindOfClass:RCTViewComponentView.class];
  if (!isReact && depth > 0 &&
      (CGRectIntersectsRect(frame, leftStrip) || CGRectIntersectsRect(frame, rightStrip))) {
    [out addObject:@{
      @"classes" : GSAClassChain(view),
      @"frame" : GSARect(frame),
      @"alpha" : GSANumber(view.alpha),
      @"depth" : @(depth),
      @"isBar" : @(GSAIsBarView(view)),
      @"safeAreaInsets" : GSAInsets(view.safeAreaInsets),
    }];
  }
  for (UIView *subview in view.subviews) {
    GSACollectEdgeViews(subview, leftStrip, rightStrip, out, depth + 1);
  }
}

static NSDictionary *GSAViewControllerTree(UIViewController *controller, NSUInteger depth)
{
  NSMutableArray *children = [NSMutableArray new];
  if (depth < 16) {
    for (UIViewController *child in controller.childViewControllers) {
      [children addObject:GSAViewControllerTree(child, depth + 1)];
    }
  }
  NSMutableDictionary *node = [@{
    @"class" : NSStringFromClass(controller.class),
    @"children" : children,
    @"additionalSafeAreaInsets" : GSAInsets(controller.additionalSafeAreaInsets),
  } mutableCopy];
  if (controller.isViewLoaded) {
    node[@"viewFrame"] = GSARect([controller.view convertRect:controller.view.bounds toView:nil]);
    node[@"safeAreaInsets"] = GSAInsets(controller.view.safeAreaInsets);
  }
  if (controller.presentedViewController != nil && controller.presentedViewController.presentingViewController == controller &&
      depth < 16) {
    node[@"presented"] = GSAViewControllerTree(controller.presentedViewController, depth + 1);
  }
  return node;
}

static NSDictionary *GSAWindowDiagnostics(UIWindow *window, UIWindow *observed)
{
  UIWindowScene *scene = window.windowScene;
  UITraitCollection *traits = window.traitCollection;
  NSMutableDictionary *info = [@{
    @"class" : NSStringFromClass(window.class),
    @"isKey" : @(window.isKeyWindow),
    @"windowId" : GSAWindowId(window),
    @"isObserved" : @(window == observed),
    @"hidden" : @(window.hidden),
    @"frame" : GSARect(window.frame),
    @"safeAreaInsets" : GSAInsets(window.safeAreaInsets),
    @"traits" : @{
      @"horizontalSizeClass" : @(traits.horizontalSizeClass),
      @"verticalSizeClass" : @(traits.verticalSizeClass),
      @"layoutDirection" : @(traits.layoutDirection),
      @"verticalBarEdge" : GSAVerticalBarEdgeName(traits) ?: NSNull.null,
    },
  } mutableCopy];

  if (scene != nil) {
    UIStatusBarManager *statusBar = scene.statusBarManager;
    UIInterfaceOrientation orientation = UIInterfaceOrientationUnknown;
    if (@available(iOS 16.0, *)) {
      orientation = scene.effectiveGeometry.interfaceOrientation;
    }
    info[@"scene"] = @{
      @"interfaceOrientation" : @(orientation),
      @"coordinateSpaceBounds" : GSARect(scene.coordinateSpace.bounds),
      @"screenBounds" : GSARect(scene.screen.bounds),
      @"screenScale" : GSANumber(scene.screen.scale),
      @"statusBar" : @{
        @"frame" : GSARect(statusBar.statusBarFrame),
        @"frameInWindow" : GSARect([window convertRect:statusBar.statusBarFrame
                                     fromCoordinateSpace:scene.coordinateSpace]),
        @"hidden" : @(statusBar.isStatusBarHidden),
      },
    };
  }

#if GSA_HAS_IOS_26_SDK
  if (@available(iOS 26.0, *)) {
    info[@"cornerAdaptedInsets"] = @{
      @"vertical" : GSAInsets([window
          edgeInsetsForLayoutRegion:[UIViewLayoutRegion
                                        safeAreaLayoutRegionWithCornerAdaptation:UIViewLayoutRegionAdaptivityAxisVertical]]),
      @"horizontal" : GSAInsets([window
          edgeInsetsForLayoutRegion:[UIViewLayoutRegion safeAreaLayoutRegionWithCornerAdaptation:
                                                            UIViewLayoutRegionAdaptivityAxisHorizontal]]),
    };
  }
#endif

#if GSA_HAS_IOS_27_1_SDK
  if (@available(iOS 27.1, *)) {
    info[@"reservedRegions"] = @{
      @"occlusion" : GSAReservedRegions(window, [UIViewReservedRegionKind occlusionRegionKind], YES),
      @"division" : GSAReservedRegions(window, [UIViewReservedRegionKind divisionRegionKind], YES),
    };
    NSMutableArray *barRegions = [NSMutableArray new];
    CGFloat sideInset = MAX(window.safeAreaInsets.left, window.safeAreaInsets.right);
    CGFloat barExtent = sideInset > 0 ? sideInset : GSADefaultVerticalBarExtent;
    for (NSString *edge in @[ @"leading", @"trailing" ]) {
      for (NSNumber *extent in @[ @44, @64, @(barExtent) ]) {
        if (extent.doubleValue <= 0) {
          continue;
        }
        [barRegions addObject:@{
          @"edge" : edge,
          @"extent" : extent,
          @"insets" : GSAInsets(GSABarRegionInsets(window, edge, extent.doubleValue)),
        }];
      }
    }
    info[@"barRegions"] = barRegions;
    NSMutableArray *topBarRegions = [NSMutableArray new];
    for (NSNumber *extent in @[ @44, @48, @56 ]) {
      [topBarRegions addObject:@{
        @"extent" : extent,
        @"insets" : GSAInsets([window
            edgeInsetsForLayoutRegion:[UIViewLayoutRegion layoutRegionForBarOnEdge:UIRectEdgeTop
                                                                            extent:extent.doubleValue]]),
      }];
    }
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270200
    if (@available(iOS 27.2, *)) {
      [topBarRegions addObject:@{
        @"extent" : @"default",
        @"insets" : GSAInsets([window edgeInsetsForLayoutRegion:[UIViewLayoutRegion layoutRegionForBarOnEdge:UIRectEdgeTop]]),
      }];
    }
#endif
    info[@"topBarRegions"] = topBarRegions;
    info[@"bottomBarInset"] = GSANumber(
        [window edgeInsetsForLayoutRegion:[UIViewLayoutRegion layoutRegionForBarOnEdge:UIRectEdgeBottom extent:48]]
            .bottom);
    NSDictionary *hingeState = GSAHingeState(window);
    if (hingeState != nil) {
      info[@"hinge"] = hingeState;
    }
  }
#endif

  info[@"metrics"] = GSAMetricsForView(window, nil) ?: NSNull.null;
  GSAWindowBars *bars = [GSAWindowBars scanForView:window];
  NSMutableArray *barViews = [NSMutableArray new];
  for (UIView *bar in bars.barViews) {
    [barViews addObject:@{
      @"classes" : GSAClassChain(bar),
      @"frame" : GSARect([bar convertRect:bar.bounds toView:nil]),
      @"visible" : @(GSAIsVisible(bar)),
    }];
  }
  info[@"bars"] = @{
    @"views" : barViews,
    @"containersVisible" : @(bars.containersVisible),
    @"barItemsKnown" : @(bars.barItemsKnown),
  };
  if (window.rootViewController != nil) {
    info[@"viewControllers"] = GSAViewControllerTree(window.rootViewController, 0);
  }

  CGFloat stripWidth = MAX(100, MAX(window.safeAreaInsets.left, window.safeAreaInsets.right));
  CGRect bounds = window.bounds;
  CGRect leftStrip = CGRectMake(0, 0, stripWidth, bounds.size.height);
  CGRect rightStrip = CGRectMake(bounds.size.width - stripWidth, 0, stripWidth, bounds.size.height);
  NSMutableArray *edgeViews = [NSMutableArray new];
  GSACollectEdgeViews(window, leftStrip, rightStrip, edgeViews, 0);
  info[@"viewsNearEdges"] = edgeViews;

  return info;
}

NSDictionary *GSADiagnostics(void)
{
  UIWindow *observed = GSAWindowObserver.shared.observedWindow;
  NSMutableArray *windows = [NSMutableArray new];
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:UIWindowScene.class]) {
      continue;
    }
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      [windows addObject:GSAWindowDiagnostics(window, observed)];
    }
  }

  struct utsname systemInfo;
  uname(&systemInfo);
  return @{
    @"library" : @"react-native-granular-safe-areas",
    @"device" : @{
      @"machine" : @(systemInfo.machine),
      @"model" : UIDevice.currentDevice.model,
      @"systemVersion" : UIDevice.currentDevice.systemVersion,
    },
    @"sdk" : @{
      @"iphoneOSVersionMaxAllowed" : @(__IPHONE_OS_VERSION_MAX_ALLOWED),
      @"hasIOS27_1SDK" : @(GSA_HAS_IOS_27_1_SDK),
    },
    @"observedWindowId" : observed != nil ? GSAWindowId(observed) : NSNull.null,
    @"windows" : windows,
  };
}
