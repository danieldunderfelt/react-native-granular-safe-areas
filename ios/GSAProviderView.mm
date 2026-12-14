#import "GSAProviderView.h"

#import "GSAMetricsMonitor.h"

// React Native's mounting headers have doc comments that warn under -Wdocumentation.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdocumentation-deprecated-sync"
#import <React/RCTMountingTransactionObserving.h>
#pragma clang diagnostic pop
#import <react/renderer/components/GranularSafeAreasSpec/ComponentDescriptors.h>
#import <react/renderer/components/GranularSafeAreasSpec/EventEmitters.h>
#import <react/renderer/components/GranularSafeAreasSpec/Props.h>
#import <react/renderer/components/GranularSafeAreasSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface GSAProviderView () <RCTGranularSafeAreaProviderViewViewProtocol, RCTMountingTransactionObserving>
@end

@implementation GSAProviderView {
  GSAMetricsMonitor *_monitor;
  /// The scope id JS gave this provider, or 0.
  NSInteger _scopeId;
  /// The key this provider is registered under (`GSAScopeKey`), or nil.
  NSNumber *_Nullable _registeredKey;
  /// The window the provider was last in, and where its origin was there, for content presented from inside the scope
  /// while the provider is out of every window.
  __weak UIWindow *_lastWindow;
  CGPoint _lastOriginInWindow;
}

/// Every mounted provider, by its surface and the scope id JS gave it (`GSAScopeKey`). Weak, so a provider that's gone
/// isn't found.
static NSMapTable<NSNumber *, GSAProviderView *> *GSAProvidersByScope(void)
{
  static NSMapTable<NSNumber *, GSAProviderView *> *providers;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    providers = [NSMapTable strongToWeakObjectsMapTable];
  });
  return providers;
}

/// The key the provider of `scopeId` in `surfaceId` is registered under. `nil` for no scope (0), or a view that isn't
/// in a surface yet.
static NSNumber *_Nullable GSAScopeKey(NSInteger surfaceId, NSInteger scopeId)
{
  if (scopeId == 0 || surfaceId < 0) {
    return nil;
  }
  return @(((int64_t)surfaceId << 32) | (int64_t)(uint32_t)scopeId);
}

+ (NSInteger)surfaceIdForEventEmitter:(const std::shared_ptr<const EventEmitter> &)eventEmitter
{
  if (eventEmitter == nullptr) {
    return -1;
  }
  const auto &target = eventEmitter->getEventTarget();
  return target != nullptr ? target->getSurfaceId() : -1;
}

+ (nullable GSAProviderView *)providerForScopeId:(NSInteger)scopeId surfaceId:(NSInteger)surfaceId
{
  NSNumber *key = GSAScopeKey(surfaceId, scopeId);
  return key != nil ? [GSAProvidersByScope() objectForKey:key] : nil;
}

+ (nullable UIView *)spaceForScopeId:(NSInteger)scopeId
                           surfaceId:(NSInteger)surfaceId
                              window:(UIWindow *)window
                              offset:(CGPoint *)offset
                              bounds:(CGRect *)bounds
{
  *offset = CGPointZero;
  if (scopeId == 0) {
    *bounds = window.bounds;
    return window;
  }
  GSAProviderView *provider = [self providerForScopeId:scopeId surfaceId:surfaceId];
  if (provider == nil) {
    return nil;
  }
  *bounds = provider.bounds;
  if (provider.window == window) {
    return provider;
  }
  if (provider.window == nil && provider->_lastWindow == window) {
    // Out of the window under a full-screen modal: its regions still are where it was when it left.
    *offset = provider->_lastOriginInWindow;
    return window;
  }
  return nil;
}

/// Registers under its surface and scope id, for the views JS gives the scope's regions: once it has both, which the
/// props and the event emitter bring. The latest registration for a key wins.
- (void)updateRegistration
{
  NSNumber *key = GSAScopeKey([GSAProviderView surfaceIdForEventEmitter:_eventEmitter], _scopeId);
  NSMapTable<NSNumber *, GSAProviderView *> *providers = GSAProvidersByScope();
  if (_registeredKey != nil && ![_registeredKey isEqual:key] && [providers objectForKey:_registeredKey] == self) {
    [providers removeObjectForKey:_registeredKey];
  }
  _registeredKey = key;
  if (key != nil && [providers objectForKey:key] != self) {
    [providers setObject:self forKey:key];
  }
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<GranularSafeAreaProviderViewComponentDescriptor>();
}

// UIKit only calls -updateConstraints on views that take part in constraint-based layout, and that's where reserved
// region changes (the camera area growing for a Live Activity, the fold, the inner camera) are observed.
+ (BOOL)requiresConstraintBasedLayout
{
  return YES;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const GranularSafeAreaProviderViewProps>();
    _props = defaultProps;
    __weak __typeof(self) weakSelf = self;
    _monitor = [[GSAMetricsMonitor alloc] initWithView:self
                                              onChange:^(NSString *payload) {
                                                [weakSelf emitMetrics:payload];
                                              }];
  }
  return self;
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
  const auto &newProps = *std::static_pointer_cast<const GranularSafeAreaProviderViewProps>(props);
  _monitor.paused = newProps.paused;
  _scopeId = newProps.scopeId;
  [self updateRegistration];
  [super updateProps:props oldProps:oldProps];
}

#pragma mark - Change sources

- (void)willMoveToWindow:(UIWindow *)newWindow
{
  [super willMoveToWindow:newWindow];
  UIWindow *window = self.window;
  if (newWindow == nil && window != nil) {
    _lastWindow = window;
    _lastOriginInWindow = [self convertPoint:CGPointZero toView:nil];
  }
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [_monitor viewDidMoveToWindow];
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  // This runs whenever React Native changes the provider's children, but the monitor only reports when the provider
  // itself moved or resized.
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

/// Any transaction can move the provider without resizing it, which doesn't lay it out: React Native moving it or one
/// of its ancestors.
- (void)mountingTransactionDidMount:(const MountingTransaction &)transaction
               withSurfaceTelemetry:(const SurfaceTelemetry &)surfaceTelemetry
{
  [_monitor viewMayHaveMoved];
}

#pragma mark - Reporting

- (void)emitMetrics:(NSString *)payload
{
  if (_eventEmitter == nullptr) {
    return;
  }
  std::static_pointer_cast<const GranularSafeAreaProviderViewEventEmitter>(_eventEmitter)
      ->onMetricsChange({.payload = std::string(payload.UTF8String)});
}

- (void)updateEventEmitter:(const EventEmitter::Shared &)eventEmitter
{
  [super updateEventEmitter:eventEmitter];
  // A new emitter hasn't seen anything yet. It also says which surface the provider is in.
  [_monitor resetReported];
  [self updateRegistration];
}

- (void)prepareForRecycle
{
  [super prepareForRecycle];
  [_monitor stop];
  // The next scope this view is used for registers it again.
  _scopeId = 0;
  [self updateRegistration];
  _lastWindow = nil;
}

#pragma mark - Commands

- (void)handleCommand:(const NSString *)commandName args:(const NSArray *)args
{
  RCTGranularSafeAreaProviderViewHandleCommand(self, commandName, args);
}

/// Re-scans the bars and reports if anything changed. Also the `refresh` command, which JS sends when new granular
/// views mount, e.g. after navigation changed the bars.
- (void)refresh
{
  [_monitor refresh];
}

@end
