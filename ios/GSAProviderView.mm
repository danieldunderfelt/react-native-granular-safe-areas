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
  /// The id this provider is registered under, or 0.
  NSInteger _scopeId;
  /// The window the provider was last in, and where its origin was there, for content presented from inside the scope
  /// while the provider is out of every window.
  __weak UIWindow *_lastWindow;
  CGPoint _lastOriginInWindow;
}

/// Every mounted provider, by the scope id JS gave it. Weak, so a provider that's gone isn't found.
static NSMapTable<NSNumber *, GSAProviderView *> *GSAProvidersByScope(void)
{
  static NSMapTable<NSNumber *, GSAProviderView *> *providers;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    providers = [NSMapTable strongToWeakObjectsMapTable];
  });
  return providers;
}

+ (nullable GSAProviderView *)providerForScopeId:(NSInteger)scopeId
{
  return scopeId != 0 ? [GSAProvidersByScope() objectForKey:@(scopeId)] : nil;
}

+ (nullable UIView *)spaceForScopeId:(NSInteger)scopeId
                              window:(UIWindow *)window
                              offset:(CGPoint *)offset
                              bounds:(CGRect *)bounds
{
  *offset = CGPointZero;
  if (scopeId == 0) {
    *bounds = window.bounds;
    return window;
  }
  GSAProviderView *provider = [self providerForScopeId:scopeId];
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

/// Registers under `scopeId`, for the views JS gives the scope's regions. The latest registration for an id wins.
- (void)registerUnderScopeId:(NSInteger)scopeId
{
  if (scopeId == _scopeId) {
    return;
  }
  NSMapTable<NSNumber *, GSAProviderView *> *providers = GSAProvidersByScope();
  if (_scopeId != 0 && [providers objectForKey:@(_scopeId)] == self) {
    [providers removeObjectForKey:@(_scopeId)];
  }
  _scopeId = scopeId;
  if (scopeId != 0) {
    [providers setObject:self forKey:@(scopeId)];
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
  [self registerUnderScopeId:newProps.scopeId];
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
  // A new emitter hasn't seen anything yet.
  [_monitor resetReported];
}

- (void)prepareForRecycle
{
  [super prepareForRecycle];
  [_monitor stop];
  // The next scope this view is used for registers it again.
  [self registerUnderScopeId:0];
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
