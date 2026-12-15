#import "GSAMetricsMonitor.h"

#import "GSAMetrics.h"

static void *GSABarLayerContext = &GSABarLayerContext;
static void *GSABarHostContext = &GSABarHostContext;

/// Layer properties that change when a bar grows, shrinks, moves, hides or fades. UIKit sets the model values at the
/// start of an animation, so a change is seen as soon as it begins, not when it ends.
static NSArray<NSString *> *GSAObservedBarKeys(void)
{
  static NSArray<NSString *> *keys = @[ @"bounds", @"position", @"transform", @"hidden", @"opacity", @"masksToBounds" ];
  return keys;
}

/// A navigator can reveal its first bar without moving any provider or previously visible bar. Every live monitor
/// shares one timer and one scan per window. It stops while the app is in the background.
static const NSTimeInterval GSAWatchdogInterval = 1.0;

/// The shortest time between two scans of a window's bars by a monitor. JS asks for one whenever views mount (each
/// batch of rows a list renders), and so do trait changes and scenes activating: the first one in a while scans on the
/// next main-queue turn, and the ones after it share one scan once the time is up. Reports don't wait for the scan:
/// they read the frames of the bars already found.
static const CFTimeInterval GSARescanInterval = 0.1;

/// The shortest time between two reports set off by a known bar changing. A large title collapsing changes the
/// navigation bar on every frame of the scroll, and every report re-renders the views that use the metrics in JS: the
/// first change reports on the next main-queue turn, and the last one once the time is up, so the bar's final state is
/// always reported.
static const CFTimeInterval GSABarReportInterval = 0.1;

/// The monitors waiting to report. They all report together on the next main-queue turn, so the monitors of a window
/// (the window observer's and every provider's in it) share one scan of its bars.
static NSHashTable<GSAMetricsMonitor *> *GSAPendingMonitors(void)
{
  static NSHashTable<GSAMetricsMonitor *> *monitors;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    monitors = [NSHashTable weakObjectsHashTable];
  });
  return monitors;
}

static BOOL GSAReportScheduled = NO;

/// The monitors the watchdog re-scans for.
static NSHashTable<GSAMetricsMonitor *> *GSAWatchedMonitors(void)
{
  static NSHashTable<GSAMetricsMonitor *> *monitors;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    monitors = [NSHashTable weakObjectsHashTable];
  });
  return monitors;
}

static NSTimer *_Nullable GSAWatchdog = nil;
static BOOL GSAInBackground = NO;

@interface GSAMetricsMonitor ()
+ (void)updateWatchdog;
@end

/// Follows whether the app is in the background, where the watchdog stops.
static void GSAObserveApplicationState(void)
{
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    GSAInBackground = UIApplication.sharedApplication.applicationState == UIApplicationStateBackground;
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserverForName:UIApplicationDidEnterBackgroundNotification
                        object:nil
                         queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *notification) {
                      GSAInBackground = YES;
                      [GSAMetricsMonitor updateWatchdog];
                    }];
    [center addObserverForName:UIApplicationWillEnterForegroundNotification
                        object:nil
                         queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *notification) {
                      GSAInBackground = NO;
                      [GSAMetricsMonitor updateWatchdog];
                    }];
  });
}

@implementation GSAMetricsMonitor {
  __weak UIView *_view;
  void (^_onChange)(NSString *payload);
  NSString *_Nullable _lastPayload;
  /// The last scan of the window's bars. Cleared by the events that can add or remove bars.
  GSAWindowBars *_Nullable _barsCache;
  /// When the bars were last scanned for, and whether a scan is waiting for `GSARescanInterval` to pass.
  CFTimeInterval _lastScanTime;
  BOOL _rescanScheduled;
  /// When a bar changing last set off a report, and whether one is waiting for `GSABarReportInterval` to pass.
  CFTimeInterval _lastBarReportTime;
  BOOL _barReportScheduled;
  /// Layers of the cached bars, observed so a bar changing size or visibility reports straight away.
  NSArray<CALayer *> *_Nullable _observedLayers;
  NSSet<CALayer *> *_Nullable _observedBarHosts;
  CGSize _lastBoundsSize;
  CGRect _lastFrameInWindow;
  /// Window trait registration for nested provider views whose own traits can lag or omit `verticalBarEdge` during
  /// folds or inside split-view inspector columns.
  __weak UIWindow *_observedWindow;
  id _Nullable _windowTraitRegistration;
  /// `UIHingeInteraction` (iOS 27.1+) attached to `_view` to observe authoritative hinge capability and status.
  id<UIInteraction> _Nullable _hingeInteraction;
  BOOL _hasHinge;
  NSString *_Nullable _hingeStatus;
}

- (instancetype)initWithView:(UIView *)view onChange:(void (^)(NSString *payload))onChange
{
  if (self = [super init]) {
    _view = view;
    _onChange = [onChange copy];
    if (@available(iOS 17.0, *)) {
      // Poses change the size classes; a right-to-left switch changes which side "trailing" is.
      NSMutableArray<UITrait> *traits = [@[
        UITraitHorizontalSizeClass.class, UITraitVerticalSizeClass.class, UITraitLayoutDirection.class
      ] mutableCopy];
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
      if (@available(iOS 27.1, *)) {
        [traits addObjectsFromArray:UITraitCollection.systemTraitsAffectingVerticalBarEdge];
      }
#endif
      [view registerForTraitChanges:traits withTarget:self action:@selector(refresh)];
    }
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
    if (@available(iOS 27.1, *)) {
      __weak __typeof(self) weakSelf = self;
      UIHingeInteraction *hinge =
          [[UIHingeInteraction alloc] initWithUpdateHandler:^(UIHingeInteraction *interaction,
                                                              UIHingeInteractionUpdate *update) {
            [weakSelf handleHingeUpdate:update];
          }];
      [view addInteraction:hinge];
      _hingeInteraction = hinge;
    }
#endif
    // Anything can have changed while the app was in the background, e.g. a Live Activity started.
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(refresh)
                                               name:UISceneDidActivateNotification
                                             object:nil];
    GSAObserveApplicationState();
  }
  return self;
}

- (void)dealloc
{
  [NSNotificationCenter.defaultCenter removeObserver:self];
  [self stopObservingWindowTraits];
  if (_hingeInteraction != nil) {
    [_view removeInteraction:_hingeInteraction];
    _hingeInteraction = nil;
  }
  [self stopObservingBars];
  // A monitor that's going away already reads as gone from the weak tables, so this stops the timer unless another
  // monitor wants it.
  [GSAMetricsMonitor updateWatchdog];
}

#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
- (void)handleHingeUpdate:(UIHingeInteractionUpdate *)update API_AVAILABLE(ios(27.1))
{
  UIView *view = _view;
  UIWindow *window = GSAWindowOf(view);
  if (_paused || window == nil) {
    return;
  }
  BOOL hasHinge = _hasHinge || update.hinge != nil;
  NSString *status = nil;
  if (update.hinge != nil) {
    switch (update.hinge.status) {
      case UIHingeStatusClosed:
        status = @"closed";
        break;
      case UIHingeStatusPartiallyOpen:
        status = @"partially-open";
        break;
      case UIHingeStatusFullyOpen:
        status = @"fully-open";
        break;
      default:
        status = nil;
        break;
    }
  }
  BOOL statusChanged = status != _hingeStatus && ![status isEqualToString:_hingeStatus];
  if (hasHinge == _hasHinge && !statusChanged) {
    return;
  }
  _hasHinge = hasHinge;
  _hingeStatus = status;
  GSARecordHingeState(window, _hasHinge, _hingeStatus);
  [self scheduleUpdate];
}
#endif

- (void)observeWindowTraits
{
  UIView *view = _view;
  UIWindow *window = [view isKindOfClass:UIWindow.class] ? nil : view.window;
  if (window == _observedWindow) {
    return;
  }
  [self stopObservingWindowTraits];
  _observedWindow = window;
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
  if (@available(iOS 27.1, *)) {
    if (window != nil) {
      _windowTraitRegistration =
          [window registerForTraitChanges:UITraitCollection.systemTraitsAffectingVerticalBarEdge
                               withTarget:self
                                   action:@selector(refresh)];
    }
  }
#endif
}

- (void)stopObservingWindowTraits
{
  if (@available(iOS 17.0, *)) {
    if (_observedWindow != nil && _windowTraitRegistration != nil) {
      [_observedWindow unregisterForTraitChanges:_windowTraitRegistration];
    }
  }
  _observedWindow = nil;
  _windowTraitRegistration = nil;
}

#pragma mark - Host callbacks

- (void)setPaused:(BOOL)paused
{
  if (_paused == paused) {
    return;
  }
  _paused = paused;
  if (paused) {
    [self stop];
    if (_hingeInteraction != nil) {
      [_view removeInteraction:_hingeInteraction];
    }
  } else {
    if (_hingeInteraction != nil) {
      [_view addInteraction:_hingeInteraction];
    }
    [self viewDidMoveToWindow];
  }
}

- (void)viewDidMoveToWindow
{
  if (_paused) {
    return;
  }
  UIView *view = _view;
  [self observeWindowTraits];
  if (view.window != nil) {
    if (_hasHinge || _hingeStatus.length > 0) {
      GSARecordHingeState(view.window, _hasHinge, _hingeStatus);
    }
    [view setNeedsUpdateConstraints];
    [self refresh];
  } else {
    [self stopObservingBars];
    [self setWatchdogRunning:NO];
    _barsCache = nil;
    _lastFrameInWindow = CGRectZero;
  }
}

- (void)viewDidLayoutSubviews
{
  [self viewMayHaveMoved];
}

- (void)viewMayHaveMoved
{
  // Only the host's own size or position can change what it reports; everything else has its own callback.
  UIView *view = _view;
  if (_paused || view.window == nil) {
    return;
  }
  CGRect frameInWindow = [view convertRect:view.bounds toView:nil];
  if (CGRectEqualToRect(frameInWindow, _lastFrameInWindow)) {
    return;
  }
  _lastFrameInWindow = frameInWindow;
  if (!CGSizeEqualToSize(view.bounds.size, _lastBoundsSize)) {
    _lastBoundsSize = view.bounds.size;
    _barsCache = nil;
  }
  [self scheduleUpdate];
}

- (void)viewSafeAreaInsetsDidChange
{
  [self refresh];
}

- (void)viewTraitCollectionDidChange:(UITraitCollection *_Nullable)previousTraitCollection
{
  if (@available(iOS 17.0, *)) {
    // Registered for the traits that matter instead, in -initWithView:onChange:.
    return;
  }
  // Poses change the size classes; a right-to-left switch changes which side "trailing" is.
  UITraitCollection *traits = _view.traitCollection;
  if (traits.horizontalSizeClass != previousTraitCollection.horizontalSizeClass ||
      traits.verticalSizeClass != previousTraitCollection.verticalSizeClass ||
      traits.layoutDirection != previousTraitCollection.layoutDirection) {
    [self refresh];
  }
}

- (void)viewUpdateConstraints
{
  if (_paused) {
    return;
  }
  UIView *view = _view;
  if (view != nil) {
    GSAObserveReservedRegions(view);
  }
  [self refresh];
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context
{
  if (context == GSABarHostContext) {
    // UIKit may swap one platter for another. Reading only the old views in between would report an empty bar.
    // Wait for the coalesced scan, even if it is throttled.
    [self rescanBars];
  } else if (context == GSABarLayerContext) {
    // A known bar changed; its frame is read fresh from the cached view, so no re-scan is needed.
    [self barChanged];
  } else {
    [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
  }
}

#pragma mark - Reporting

- (void)refresh
{
  if (_paused) {
    return;
  }
  [self rescanBars];
  if (_barsCache != nil) {
    // Other changes (e.g. new insets) need a report even if the scan has to wait.
    [self scheduleUpdate];
  }
}

- (void)resetReported
{
  _lastPayload = nil;
  [self scheduleUpdate];
}

- (void)stop
{
  _lastPayload = nil;
  _barsCache = nil;
  _lastBoundsSize = CGSizeZero;
  _lastFrameInWindow = CGRectZero;
  [GSAPendingMonitors() removeObject:self];
  [self stopObservingWindowTraits];
  [self stopObservingBars];
  [self setWatchdogRunning:NO];
}

/// Schedules a fresh scan and report for the next main-queue turn, or once `GSARescanInterval` has passed.
- (void)rescanBars
{
  if (_barsCache != nil && _rescanScheduled) {
    return;
  }
  const CFTimeInterval wait = _lastScanTime + GSARescanInterval - CACurrentMediaTime();
  if (_barsCache == nil || wait <= 0) {
    _barsCache = nil;
    [self scheduleUpdate];
    return;
  }
  _rescanScheduled = YES;
  __weak __typeof(self) weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(wait * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    __typeof(self) strongSelf = weakSelf;
    if (strongSelf != nil) {
      strongSelf->_rescanScheduled = NO;
      strongSelf->_barsCache = nil;
      [strongSelf scheduleUpdate];
    }
  });
}

/// Reports a known bar's change: on the next main-queue turn, or once `GSABarReportInterval` has passed since the last
/// report a bar set off.
- (void)barChanged
{
  const CFTimeInterval wait = _lastBarReportTime + GSABarReportInterval - CACurrentMediaTime();
  if (wait <= 0) {
    _lastBarReportTime = CACurrentMediaTime();
    [self scheduleUpdate];
    return;
  }
  if (_barReportScheduled) {
    return;
  }
  _barReportScheduled = YES;
  __weak __typeof(self) weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(wait * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    __typeof(self) strongSelf = weakSelf;
    if (strongSelf != nil) {
      strongSelf->_barReportScheduled = NO;
      strongSelf->_lastBarReportTime = CACurrentMediaTime();
      [strongSelf scheduleUpdate];
    }
  });
}

/// Coalesces the change sources, which tend to fire together, into one read on the next main-queue turn, together with
/// every other monitor's.
- (void)scheduleUpdate
{
  if (_paused || _view.window == nil) {
    return;
  }
  [GSAPendingMonitors() addObject:self];
  if (GSAReportScheduled) {
    return;
  }
  GSAReportScheduled = YES;
  dispatch_async(dispatch_get_main_queue(), ^{
    GSAReportScheduled = NO;
    NSArray<GSAMetricsMonitor *> *monitors = GSAPendingMonitors().allObjects;
    [GSAPendingMonitors() removeAllObjects];
    // Monitors in the same window that need their bars scanned share one scan.
    NSMapTable<UIWindow *, GSAWindowBars *> *scans = [NSMapTable strongToStrongObjectsMapTable];
    for (GSAMetricsMonitor *monitor in monitors) {
      [monitor emitIfChangedWithScans:scans];
    }
  });
}

- (void)emitIfChangedWithScans:(NSMapTable<UIWindow *, GSAWindowBars *> *)scans
{
  UIView *view = _view;
  UIWindow *window = view.window;
  if (_paused || view == nil || window == nil || view.bounds.size.width <= 0 || view.bounds.size.height <= 0) {
    return;
  }
  if (_barsCache == nil) {
    _barsCache = [scans objectForKey:window];
    if (_barsCache == nil) {
      _barsCache = [GSAWindowBars scanForView:view];
      [scans setObject:_barsCache forKey:window];
    }
    _lastScanTime = CACurrentMediaTime();
  }
  NSDictionary *metrics = GSAMetricsForView(view, &_barsCache);
  if (metrics == nil) {
    return;
  }
  [self observeBars:_barsCache.barViews];
  [self observeBarHosts:_barsCache.barHostLayers];
  [self setWatchdogRunning:YES];

  NSString *payload = GSAJSONString(metrics);
  if (payload.length == 0 || [payload isEqualToString:_lastPayload]) {
    return;
  }
  _lastPayload = payload;
  _onChange(payload);
}

#pragma mark - Bar observation

- (void)observeBars:(NSArray<UIView *> *_Nullable)bars
{
  // A wrapper can move or fade the whole bar without changing the bar's own layer. Observe shared ancestors once.
  NSMutableOrderedSet<CALayer *> *unique = [NSMutableOrderedSet orderedSetWithCapacity:bars.count];
  for (UIView *bar in bars) {
    for (UIView *node = bar; node != nil && node != bar.window; node = node.superview) {
      if ([unique containsObject:node.layer]) {
        break;
      }
      [unique addObject:node.layer];
    }
  }
  NSArray<CALayer *> *layers = unique.array;
  if ([layers isEqualToArray:_observedLayers ?: @[]]) {
    return;
  }
  [self stopObservingBarLayers];
  for (CALayer *layer in layers) {
    for (NSString *key in GSAObservedBarKeys()) {
      [layer addObserver:self forKeyPath:key options:0 context:GSABarLayerContext];
    }
  }
  // Holding the layers keeps them alive until they are unobserved, so removing the observers is always safe.
  _observedLayers = layers;
}

- (void)stopObservingBarLayers
{
  for (CALayer *layer in _observedLayers) {
    for (NSString *key in GSAObservedBarKeys()) {
      [layer removeObserver:self forKeyPath:key context:GSABarLayerContext];
    }
  }
  _observedLayers = nil;
}

- (void)observeBarHosts:(NSSet<CALayer *> *_Nullable)hosts
{
  if (_observedBarHosts == hosts) {
    return;
  }
  for (CALayer *layer in _observedBarHosts) {
    if (![hosts containsObject:layer]) {
      [layer removeObserver:self forKeyPath:@"sublayers" context:GSABarHostContext];
    }
  }
  for (CALayer *layer in hosts) {
    if (![_observedBarHosts containsObject:layer]) {
      [layer addObserver:self forKeyPath:@"sublayers" options:0 context:GSABarHostContext];
    }
  }
  _observedBarHosts = hosts;
}

- (void)stopObservingBars
{
  [self stopObservingBarLayers];
  [self observeBarHosts:nil];
}

#pragma mark - Watchdog

- (void)setWatchdogRunning:(BOOL)running
{
  NSHashTable<GSAMetricsMonitor *> *watched = GSAWatchedMonitors();
  if (running == [watched containsObject:self]) {
    return;
  }
  if (running) {
    [watched addObject:self];
  } else {
    [watched removeObject:self];
  }
  [GSAMetricsMonitor updateWatchdog];
}

/// Runs the shared timer while a monitor wants it and the app is in the foreground.
+ (void)updateWatchdog
{
  // Not `count`, which can still include monitors that are gone.
  const BOOL wanted = !GSAInBackground && GSAWatchedMonitors().allObjects.count > 0;
  if (wanted && GSAWatchdog == nil) {
    GSAWatchdog = [NSTimer scheduledTimerWithTimeInterval:GSAWatchdogInterval
                                                  repeats:YES
                                                    block:^(NSTimer *timer) {
                                                      [GSAMetricsMonitor watchdogFired];
                                                    }];
    GSAWatchdog.tolerance = GSAWatchdogInterval / 2;
  } else if (!wanted && GSAWatchdog != nil) {
    [GSAWatchdog invalidate];
    GSAWatchdog = nil;
  }
}

+ (void)watchdogFired
{
  NSArray<GSAMetricsMonitor *> *monitors = GSAWatchedMonitors().allObjects;
  if (monitors.count == 0) {
    [self updateWatchdog];
    return;
  }
  NSMapTable<UIWindow *, GSAWindowBars *> *scans = [NSMapTable strongToStrongObjectsMapTable];
  for (GSAMetricsMonitor *monitor in monitors) {
    // A scene in the background shows nothing that can change; it's read again when it becomes active.
    UIView *view = monitor->_view;
    UIWindow *window = view.window;
    if (window == nil || monitor.isPaused || window.windowScene.activationState == UISceneActivationStateBackground) {
      continue;
    }
    GSAWindowBars *bars = [scans objectForKey:window];
    if (bars == nil) {
      bars = [GSAWindowBars scanForView:window];
      [scans setObject:bars forKey:window];
    }
    GSAWindowBars *previous = monitor->_barsCache;
    monitor->_barsCache = bars;
    monitor->_lastScanTime = CACurrentMediaTime();
    // Nothing to remeasure in an unchanged empty hierarchy. Avoid rebuilding and serializing every scope.
    if (previous != nil && previous.barViews.count == 0 && bars.barViews.count == 0 &&
        previous.containersVisible == bars.containersVisible && previous.barItemsKnown == bars.barItemsKnown &&
        [previous.barHostLayers isEqualToSet:bars.barHostLayers]) {
      continue;
    }
    [monitor scheduleUpdate];
  }
}

@end
