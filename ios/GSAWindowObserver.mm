#import "GSAWindowObserver.h"

#import "GSAMetricsMonitor.h"

#import <React/RCTUtils.h>
#import <React/RCTViewComponentView.h>

/// The empty view the observer puts behind everything in the window.
@interface GSAWindowObserverView : UIView
@property (nonatomic, readonly) GSAMetricsMonitor *monitor;
@end

@implementation GSAWindowObserverView

// UIKit only calls -updateConstraints on views that take part in constraint-based layout, and that's where reserved
// region changes are observed.
+ (BOOL)requiresConstraintBasedLayout
{
  return YES;
}

- (instancetype)initWithFrame:(CGRect)frame onChange:(void (^)(NSString *payload))onChange
{
  if (self = [super initWithFrame:frame]) {
    self.userInteractionEnabled = NO;
    self.accessibilityElementsHidden = YES;
    self.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _monitor = [[GSAMetricsMonitor alloc] initWithView:self onChange:onChange];
  }
  return self;
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [_monitor viewDidMoveToWindow];
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [_monitor viewDidLayoutSubviews];
}

- (void)safeAreaInsetsDidChange
{
  [super safeAreaInsetsDidChange];
  [_monitor viewSafeAreaInsetsDidChange];
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection
{
  [super traitCollectionDidChange:previousTraitCollection];
  [_monitor viewTraitCollectionDidChange:previousTraitCollection];
}

- (void)updateConstraints
{
  [_monitor viewUpdateConstraints];
  [super updateConstraints];
}

@end

UIWindow *_Nullable GSAAppWindow(void)
{
  UIWindow *key = RCTKeyWindow();
  if (key != nil && !key.hidden && key.alpha >= 0.01 && key.windowLevel == UIWindowLevelNormal && key.rootViewController != nil) {
    return key;
  }
  UIWindow *fallback = nil;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:UIWindowScene.class]) {
      continue;
    }
    UIWindowScene *windowScene = (UIWindowScene *)scene;
    BOOL active = scene.activationState == UISceneActivationStateForegroundActive;
    for (UIWindow *window in windowScene.windows) {
      if (window.hidden || window.alpha < 0.01 || window.windowLevel != UIWindowLevelNormal || window.rootViewController == nil) {
        continue;
      }
      if (active && window.isKeyWindow) {
        return window;
      }
      if (fallback == nil || active) {
        fallback = window;
      }
    }
  }
  return fallback;
}

/// Whether `window` shows React Native's content: it holds the root view of a React Native surface. Root views sit
/// among UIKit's views, under the app's view controllers (or a native app's, when it embeds React Native), so the search
/// doesn't go into React Native's content.
static BOOL GSAWindowShowsReactNative(UIWindow *window)
{
  static Class root;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    root = NSClassFromString(@"RCTRootComponentView");
  });
  if (root == nil) {
    // Can't be told apart: any window will do, as it did before.
    return YES;
  }
  NSArray<UIView *> *level = @[ window ];
  for (NSUInteger depth = 0; depth < 32 && level.count > 0; depth++) {
    NSMutableArray<UIView *> *next = [NSMutableArray new];
    for (UIView *view in level) {
      if ([view isKindOfClass:root]) {
        return YES;
      }
      if (![view isKindOfClass:RCTViewComponentView.class]) {
        [next addObjectsFromArray:view.subviews];
      }
    }
    level = next;
  }
  return NO;
}

UIWindow *_Nullable GSAReactNativeWindow(UIWindow *_Nullable current, BOOL *_Nullable showsReactNative)
{
  UIWindow *key = nil;
  UIWindow *foreground = nil;
  UIWindow *any = nil;
  BOOL currentShown = NO;
  BOOL currentShowsReactNative = NO;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:UIWindowScene.class]) {
      continue;
    }
    const BOOL active = scene.activationState == UISceneActivationStateForegroundActive;
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      if (window.hidden || window.alpha < 0.01 || window.windowLevel != UIWindowLevelNormal || window.rootViewController == nil) {
        continue;
      }
      if (window == current) {
        currentShown = YES;
      }
      if (!GSAWindowShowsReactNative(window)) {
        continue;
      }
      if (window == current) {
        currentShowsReactNative = YES;
      }
      if (active && window.isKeyWindow) {
        key = window;
      }
      if (active && foreground == nil) {
        foreground = window;
      }
      if (any == nil) {
        any = window;
      }
    }
  }
  UIWindow *window = key ?: (currentShowsReactNative ? current : nil) ?: foreground ?: any;
  if (showsReactNative != NULL) {
    *showsReactNative = window != nil;
  }
  if (window != nil) {
    return window;
  }
  return currentShown ? current : GSAAppWindow();
}

@implementation GSAWindowObserver {
  GSAWindowObserverView *_Nullable _view;
  /// Who listens: a handler for each React Native instance's module, held weakly.
  NSMapTable<id, void (^)(NSString *payload)> *_handlers;
  /// What the listeners were last told, for one that starts listening later.
  NSString *_Nullable _lastPayload;
  /// Whether the window followed shows React Native's content. Until it does, the window is picked again whenever
  /// asked to refresh, which is when React Native's views mount.
  BOOL _followsReactNative;
}

+ (instancetype)shared
{
  static GSAWindowObserver *shared;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    shared = [GSAWindowObserver new];
  });
  return shared;
}

- (instancetype)init
{
  if (self = [super init]) {
    _handlers = [NSMapTable weakToStrongObjectsMapTable];
    // A transient splash, dev launcher or alert window may be key early in launch, a reload or a scene transition may
    // replace the window, and another scene may come to the front.
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
           UIWindowDidBecomeKeyNotification, UIWindowDidBecomeVisibleNotification, UIWindowDidBecomeHiddenNotification,
           UISceneDidActivateNotification, UISceneDidDisconnectNotification
         ]) {
      [center addObserver:self selector:@selector(windowDidChange:) name:name object:nil];
    }
  }
  return self;
}

- (void)dealloc
{
  [NSNotificationCenter.defaultCenter removeObserver:self];
}

- (NSArray<void (^)(NSString *payload)> *)liveHandlers
{
  NSMutableArray<void (^)(NSString *payload)> *handlers = [NSMutableArray new];
  for (id owner in _handlers.keyEnumerator) {
    void (^handler)(NSString *payload) = [_handlers objectForKey:owner];
    if (handler != nil) {
      [handlers addObject:handler];
    }
  }
  return handlers;
}

- (UIWindow *)observedWindow
{
  return _view.window ?: GSAReactNativeWindow(nil, NULL);
}

- (void)addHandler:(void (^)(NSString *payload))onChange forOwner:(id)owner
{
  [_handlers setObject:[onChange copy] forKey:owner];
  if (_view.window != nil && _lastPayload != nil) {
    // The others have been told already, so it's only this one that needs the current metrics.
    onChange(_lastPayload);
    return;
  }
  [self attach];
}

- (void)removeHandlerForOwner:(id)owner
{
  [_handlers removeObjectForKey:owner];
  if (self.liveHandlers.count == 0) {
    // Nothing is left to tell (React Native reloaded, or a native app tore it down): stop observing and scanning.
    [_view.monitor stop];
    [_view removeFromSuperview];
    _view = nil;
    _lastPayload = nil;
    _followsReactNative = NO;
    // A weak-to-strong map table keeps the handlers of owners that are gone until it resizes.
    _handlers = [NSMapTable weakToStrongObjectsMapTable];
  }
}

- (void)windowDidChange:(NSNotification *)notification
{
  if (self.liveHandlers.count > 0) {
    [self attach];
  }
}

/// Puts the view in the window to follow, if it isn't there already.
- (void)attach
{
  BOOL showsReactNative = NO;
  UIWindow *window = GSAReactNativeWindow(_view.window, &showsReactNative);
  _followsReactNative = showsReactNative;
  if (_view != nil && _view.window == window && window != nil) {
    return;
  }
  _lastPayload = nil;
  if (window == nil) {
    [_view.monitor stop];
    [_view removeFromSuperview];
    _view = nil;
    return;
  }
  if (_view != nil) {
    [_view.monitor stop];
    [_view removeFromSuperview];
    _view.frame = window.bounds;
  } else {
    __weak __typeof(self) weakSelf = self;
    _view = [[GSAWindowObserverView alloc] initWithFrame:window.bounds
                                                onChange:^(NSString *payload) {
                                                  [weakSelf emit:payload];
                                                }];
  }
  // Behind everything, so it never covers anything, including views presented later.
  [window insertSubview:_view atIndex:0];
}

- (void)emit:(NSString *)payload
{
  _lastPayload = payload;
  for (void (^handler)(NSString *payload) in self.liveHandlers) {
    handler(payload);
  }
}

- (void)refresh
{
  // Without a listener, nothing needs the window followed: an app with only `SafeAreaScope`s doesn't pay for it.
  if (self.liveHandlers.count == 0) {
    return;
  }
  if (_view.window == nil || !_followsReactNative) {
    [self attach];
  }
  [_view.monitor refresh];
}

@end
