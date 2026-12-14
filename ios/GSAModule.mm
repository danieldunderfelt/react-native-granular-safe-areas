#import "GSAModule.h"

#import "GSAMetrics.h"
#import "GSAWindowObserver.h"

#import <React/RCTInvalidating.h>
#import <React/RCTUtils.h>

@interface GSAModule () <RCTInvalidating>
@end

@implementation GSAModule {
  // Bundled copies balance their own subscriptions to this module.
  NSUInteger _windowSubscribers;
  BOOL _invalidated;
}

+ (NSString *)moduleName
{
  return @"GranularSafeAreas";
}

+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

// UIKit work: run the promise methods on the main queue.
- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (facebook::react::ModuleConstants<JS::NativeGranularSafeAreas::Constants>)constantsToExport
{
  return [self getConstants];
}

- (facebook::react::ModuleConstants<JS::NativeGranularSafeAreas::Constants>)getConstants
{
  // Same approach as react-native-safe-area-context's initialWindowMetrics: read the window synchronously so the
  // first frame is laid out with real regions. The window React Native's content is in, which the window observer
  // follows from then on.
  __block NSString *json = @"";
  RCTUnsafeExecuteOnMainQueueSync(^{
    UIWindow *window = GSAWindowObserver.shared.observedWindow;
    NSDictionary *metrics = window != nil ? GSAMetricsForView(window, nil) : nil;
    if (metrics != nil) {
      json = GSAJSONString(metrics);
    }
  });
  return facebook::react::typedConstants<JS::NativeGranularSafeAreas::Constants>({.initialWindowMetrics = json});
}

- (void)getDiagnostics:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(GSAJSONString(GSADiagnostics()));
}

- (void)observeWindow
{
  if (_invalidated) {
    return;
  }
  _windowSubscribers++;
  // Replacing our handler delivers the current snapshot to this listener too.
  __weak __typeof(self) weakSelf = self;
  void (^onChange)(NSString *payload) = ^(NSString *payload) {
    [weakSelf emitOnWindowMetricsChange:payload];
  };
  [[GSAWindowObserver shared] addHandler:onChange forOwner:self];
}

- (void)stopObservingWindow
{
  if (_windowSubscribers > 0 && --_windowSubscribers == 0) {
    [[GSAWindowObserver shared] removeHandlerForOwner:self];
  }
}

- (void)refreshWindow
{
  [[GSAWindowObserver shared] refresh];
}

/// React Native reloading, or a native app tearing it down: this instance stops listening, and once no instance is
/// left, the window observer stops following the window.
- (void)invalidate
{
  RCTExecuteOnMainQueue(^{
    self->_invalidated = YES;
    self->_windowSubscribers = 0;
    [[GSAWindowObserver shared] removeHandlerForOwner:self];
  });
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeGranularSafeAreasSpecJSI>(params);
}

@end
