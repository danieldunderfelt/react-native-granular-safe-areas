#import "GSAOwners.h"

#import <objc/runtime.h>

/// The key of the id a UIKit bar is given, which is kept on the bar itself, so it goes away with it. A weak-to-strong map
/// table would keep the ids of bars that are gone until it next resizes.
static char GSAOwnerIdKey;

static NSMapTable<NSNumber *, UIView *> *GSAViewsById(void)
{
  static NSMapTable<NSNumber *, UIView *> *table;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    table = [NSMapTable strongToWeakObjectsMapTable];
  });
  return table;
}

static NSInteger GSANextOwnerId = 1;

NSInteger GSAOwnerIdForView(UIView *view)
{
  NSNumber *existing = objc_getAssociatedObject(view, &GSAOwnerIdKey);
  if (existing != nil) {
    return existing.integerValue;
  }
  NSInteger ownerId = GSANextOwnerId++;
  objc_setAssociatedObject(view, &GSAOwnerIdKey, @(ownerId), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [GSAViewsById() setObject:view forKey:@(ownerId)];
  return ownerId;
}

void GSARegisterOwner(NSInteger ownerId, UIView *view)
{
  if (ownerId != 0) {
    [GSAViewsById() setObject:view forKey:@(ownerId)];
  }
}

void GSAUnregisterOwner(NSInteger ownerId, UIView *view)
{
  if (ownerId != 0 && [GSAViewsById() objectForKey:@(ownerId)] == view) {
    [GSAViewsById() removeObjectForKey:@(ownerId)];
  }
}

UIView *_Nullable GSAOwnerView(NSInteger ownerId)
{
  return ownerId != 0 ? [GSAViewsById() objectForKey:@(ownerId)] : nil;
}

UIView *_Nullable GSAScreenView(UIView *view)
{
  for (UIView *ancestor = view.superview; ancestor != nil; ancestor = ancestor.superview) {
    if ([ancestor.nextResponder isKindOfClass:UIViewController.class]) {
      return ancestor;
    }
  }
  return nil;
}

id<UIViewControllerTransitionCoordinator> _Nullable GSATransitionCoordinator(UIView *view)
{
  // A child returns its container's coordinator while the container transitions.
  UIView *screen = GSAScreenView(view);
  return screen != nil ? ((UIViewController *)screen.nextResponder).transitionCoordinator : nil;
}

BOOL GSAIsSizeTransition(id<UIViewControllerTransitionCoordinator> transition)
{
  return [transition viewControllerForKey:UITransitionContextFromViewControllerKey] == nil &&
      [transition viewControllerForKey:UITransitionContextToViewControllerKey] == nil;
}

BOOL GSAAreRelated(UIView *view, UIView *other)
{
  return [view isDescendantOfView:other] || [other isDescendantOfView:view];
}

/// How many superviews `view` has.
static NSUInteger GSADepth(UIView *view)
{
  NSUInteger depth = 0;
  for (UIView *current = view.superview; current != nil; current = current.superview) {
    depth++;
  }
  return depth;
}

BOOL GSAIsDrawnAbove(UIView *view, UIView *other)
{
  UIWindow *window = view.window;
  if (window == nil || other.window == nil) {
    return NO;
  }
  if (window != other.window) {
    return window.windowLevel > other.window.windowLevel;
  }
  // Where the two branches meet: bring both up to the same depth, then go up together until they're siblings. One walk
  // up each, which runs for every view and every region with an owner after every mounting transaction.
  NSUInteger depth = GSADepth(view);
  NSUInteger otherDepth = GSADepth(other);
  UIView *below = view;
  UIView *otherBelow = other;
  for (; depth > otherDepth; depth--) {
    below = below.superview;
  }
  for (; otherDepth > depth; otherDepth--) {
    otherBelow = otherBelow.superview;
  }
  if (below == otherBelow) {
    // One of them contains the other.
    return NO;
  }
  while (below.superview != otherBelow.superview) {
    below = below.superview;
    otherBelow = otherBelow.superview;
  }
  if (below.layer.zPosition != otherBelow.layer.zPosition) {
    return below.layer.zPosition > otherBelow.layer.zPosition;
  }
  NSArray<UIView *> *siblings = below.superview.subviews;
  return [siblings indexOfObjectIdenticalTo:below] > [siblings indexOfObjectIdenticalTo:otherBelow];
}

#pragma mark - Following ancestors

static void *GSAAncestorLayerContext = &GSAAncestorLayerContext;
static void *GSAAncestorScrollContext = &GSAAncestorScrollContext;

@implementation GSAAncestorObserver {
  /// The layer keys observed on a scroll view, and on any other view. A scroll view moves its content through
  /// `contentOffset`, which is observed on the view instead of its layer's `bounds`.
  NSArray<NSString *> *_scrollViewLayerKeys;
  NSArray<NSString *> *_layerKeys;
  void (^_onChange)(BOOL scrolled);
  NSArray<UIView *> *_Nullable _observed;
}

- (instancetype)initWithAppearance:(BOOL)appearance onChange:(void (^)(BOOL scrolled))onChange
{
  if (self = [super init]) {
    _scrollViewLayerKeys =
        appearance ? @[ @"position", @"transform", @"hidden", @"opacity" ] : @[ @"position", @"transform" ];
    _layerKeys = [_scrollViewLayerKeys arrayByAddingObject:@"bounds"];
    _onChange = [onChange copy];
  }
  return self;
}

- (void)dealloc
{
  [self stop];
}

- (void)observe:(NSArray<UIView *> *)views
{
  if ([views isEqualToArray:_observed ?: @[]]) {
    return;
  }
  [self stop];
  for (UIView *view in views) {
    const BOOL scrollView = [view isKindOfClass:UIScrollView.class];
    for (NSString *key in scrollView ? _scrollViewLayerKeys : _layerKeys) {
      [view.layer addObserver:self forKeyPath:key options:0 context:GSAAncestorLayerContext];
    }
    if (scrollView) {
      [view addObserver:self forKeyPath:@"contentOffset" options:0 context:GSAAncestorScrollContext];
    }
  }
  _observed = [views copy];
}

- (void)stop
{
  for (UIView *view in _observed) {
    const BOOL scrollView = [view isKindOfClass:UIScrollView.class];
    for (NSString *key in scrollView ? _scrollViewLayerKeys : _layerKeys) {
      [view.layer removeObserver:self forKeyPath:key context:GSAAncestorLayerContext];
    }
    if (scrollView) {
      [view removeObserver:self forKeyPath:@"contentOffset" context:GSAAncestorScrollContext];
    }
  }
  _observed = nil;
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context
{
  if (context == GSAAncestorLayerContext || context == GSAAncestorScrollContext) {
    _onChange(context == GSAAncestorScrollContext);
  } else {
    [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
  }
}

@end

#pragma mark - Updating once per frame

/// The order of the run-loop observer Core Animation commits the main thread's implicit transaction in, when the run
/// loop is about to wait for something to do (and when it exits). UIKit lays views out in that commit.
static const CFIndex GSACoreAnimationCommitOrder = 2000000;

typedef NS_ENUM(NSInteger, GSARunLoopPhase) {
  /// Handling events, timers, display links and dispatched blocks. What changes now is committed when the run loop is
  /// next about to wait, right after the pending updates.
  GSARunLoopPhaseRunning,
  /// Core Animation is committing, laying views out as it goes.
  GSARunLoopPhaseCommitting,
  /// Committed, and about to wait: nothing that changes now is committed until something wakes the run loop up.
  GSARunLoopPhaseCommitted,
};

static GSARunLoopPhase GSAPhase = GSARunLoopPhaseRunning;
static NSUInteger GSATurn = 0;
static BOOL GSAUpdating = NO;

static NSHashTable<id<GSABeforeCommitUpdating>> *GSAPendingUpdates(void)
{
  static NSHashTable<id<GSABeforeCommitUpdating>> *pending;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    pending = [NSHashTable hashTableWithOptions:NSPointerFunctionsWeakMemory | NSPointerFunctionsObjectPointerPersonality];
  });
  return pending;
}

static void GSARunPendingUpdates(void)
{
  NSHashTable<id<GSABeforeCommitUpdating>> *pending = GSAPendingUpdates();
  GSAUpdating = YES;
  // An update can move views that others follow, such as a dynamic view inside another one: those update in the same
  // pass of the run loop, a few levels deep at most. Anything past that waits for the next one.
  for (int pass = 0; pass < 4 && pending.count > 0; pass++) {
    NSArray<id<GSABeforeCommitUpdating>> *targets = pending.allObjects;
    [pending removeAllObjects];
    for (id<GSABeforeCommitUpdating> target in targets) {
      [target updateBeforeCommit];
    }
  }
  GSAUpdating = NO;
  if (pending.count > 0) {
    CFRunLoopWakeUp(CFRunLoopGetMain());
  }
}

/// Follows the main run loop around Core Animation's commit, on every common mode (scrolling runs the tracking mode).
void GSAObserveRunLoop(void)
{
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    CFRunLoopRef runLoop = CFRunLoopGetMain();
    CFRunLoopObserverRef started = CFRunLoopObserverCreateWithHandler(
        kCFAllocatorDefault,
        kCFRunLoopEntry | kCFRunLoopBeforeTimers | kCFRunLoopAfterWaiting,
        true,
        LONG_MIN,
        ^(CFRunLoopObserverRef observer, CFRunLoopActivity activity) {
          GSAPhase = GSARunLoopPhaseRunning;
        });
    CFRunLoopObserverRef beforeCommit = CFRunLoopObserverCreateWithHandler(
        kCFAllocatorDefault,
        kCFRunLoopBeforeWaiting | kCFRunLoopExit,
        true,
        GSACoreAnimationCommitOrder - 1,
        ^(CFRunLoopObserverRef observer, CFRunLoopActivity activity) {
          GSARunPendingUpdates();
          GSAPhase = GSARunLoopPhaseCommitting;
        });
    CFRunLoopObserverRef afterCommit = CFRunLoopObserverCreateWithHandler(
        kCFAllocatorDefault,
        kCFRunLoopBeforeWaiting | kCFRunLoopExit,
        true,
        GSACoreAnimationCommitOrder + 1,
        ^(CFRunLoopObserverRef observer, CFRunLoopActivity activity) {
          GSAPhase = GSARunLoopPhaseCommitted;
          GSATurn++;
        });
    CFRunLoopAddObserver(runLoop, started, kCFRunLoopCommonModes);
    CFRunLoopAddObserver(runLoop, beforeCommit, kCFRunLoopCommonModes);
    CFRunLoopAddObserver(runLoop, afterCommit, kCFRunLoopCommonModes);
    // Where the run loop is in its turn isn't known until the observers first run: added in the middle of Core
    // Animation's commit, they'd miss this pass, and an update asked for now would wait for something else to wake the
    // run loop. Have it go round once more instead.
    CFRunLoopWakeUp(runLoop);
  });
}

void GSAUpdateBeforeCommit(id<GSABeforeCommitUpdating> target)
{
  if (!NSThread.isMainThread) {
    // Layers can change on other threads, which commit on their own.
    __weak id<GSABeforeCommitUpdating> weakTarget = target;
    dispatch_async(dispatch_get_main_queue(), ^{
      id<GSABeforeCommitUpdating> strongTarget = weakTarget;
      if (strongTarget != nil) {
        GSAUpdateBeforeCommit(strongTarget);
      }
    });
    return;
  }
  GSAObserveRunLoop();
  [GSAPendingUpdates() addObject:target];
  if (!GSAUpdating && GSAPhase != GSARunLoopPhaseRunning) {
    // The updates for this pass have run already: have the run loop go round once more instead of waiting.
    CFRunLoopWakeUp(CFRunLoopGetMain());
  }
}

BOOL GSAIsCommitting(void)
{
  if (!NSThread.isMainThread) {
    return NO;
  }
  GSAObserveRunLoop();
  return GSAPhase == GSARunLoopPhaseCommitting;
}

NSUInteger GSARunLoopTurn(void)
{
  GSAObserveRunLoop();
  return GSATurn;
}
