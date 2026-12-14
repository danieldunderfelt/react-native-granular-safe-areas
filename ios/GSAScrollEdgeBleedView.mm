#import "GSAScrollEdgeBleedView.h"
#import "GSABleedAdjustment.h"

// React Native's mounting headers have doc comments that warn under -Wdocumentation.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdocumentation-deprecated-sync"
#import <React/RCTMountingTransactionObserving.h>
#import <React/RCTScrollViewComponentView.h>
#pragma clang diagnostic pop
#import <react/renderer/components/GranularSafeAreasSpec/ComponentDescriptors.h>
#import <react/renderer/components/GranularSafeAreasSpec/Props.h>

using namespace facebook::react;

typedef NS_ENUM(NSInteger, GSABleedSide) {
  GSABleedSideNone = 0,
  GSABleedSideLeft = 1,
  GSABleedSideRight = 2,
};

@interface GSAScrollEdgeBleedView () <RCTMountingTransactionObserving>
@end

@implementation GSAScrollEdgeBleedView {
  BOOL _enabled;
  // Fabric recycles scroll views, and doesn't reset any of this, so every modification is undone before the scroll
  // view leaves this view, or this view leaves the window or unmounts.
  __weak UIScrollView *_scrollView;
  __weak UIView *_container;
  /// React Native's plain `UIView` content wrapper inside the `UIScrollView`, which every child lives in.
  __weak UIView *_content;
  UIEdgeInsets _bleed;
  /// Whether `_scrollView` currently carries this view's bleed adjustments.
  BOOL _applied;
  GSABleedAdjustment _scrollX;
  GSABleedAdjustment _scrollWidth;
  GSABleedAdjustment _contentX;
  CGFloat _lastContainerWidth;
  BOOL _unclippedContainer;
  /// The bar's side is read from the root view controller, whose traits can settle after this view's own during a
  /// fold; observing the window ensures layout re-runs even without a subsequent size change.
  __weak UIWindow *_observedWindow;
  /// An `id<UITraitChangeRegistration>` (iOS 17+), untyped so it can be declared at the deployment target.
  id _windowTraitRegistration;
}

+ (BOOL)shouldBeRecycled
{
  return NO;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<GranularScrollEdgeBleedViewComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const GranularScrollEdgeBleedViewProps>();
    _props = defaultProps;
    _enabled = YES;
    _bleed = UIEdgeInsetsZero;
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
    if (@available(iOS 27.1, *)) {
      [self registerForTraitChanges:UITraitCollection.systemTraitsAffectingVerticalBarEdge
                         withAction:@selector(setNeedsLayout)];
    }
#endif
  }
  return self;
}

- (void)dealloc
{
  [self stopObservingWindowTraits];
  [self detach];
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
  const auto &newViewProps = *std::static_pointer_cast<const GranularScrollEdgeBleedViewProps>(props);
  BOOL enabled = newViewProps.enabled;
  [super updateProps:props oldProps:oldProps];
  if (_enabled != enabled) {
    _enabled = enabled;
    if (!_enabled) {
      [self detach];
    } else {
      [self setNeedsLayout];
    }
  }
}

#pragma mark - Lifecycle & trait observation

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [self observeWindowTraits];
  if (self.window == nil) {
    [self detach];
  } else if (_enabled) {
    [self setNeedsLayout];
  }
}

- (void)safeAreaInsetsDidChange
{
  [super safeAreaInsetsDidChange];
  if (_enabled) {
    [self setNeedsLayout];
  }
}

- (void)didAddSubview:(UIView *)subview
{
  [super didAddSubview:subview];
  if (_enabled) {
    [self setNeedsLayout];
  }
}

- (void)willRemoveSubview:(UIView *)subview
{
  UIScrollView *scrollView = _scrollView;
  if (scrollView != nil && [scrollView isDescendantOfView:subview]) {
    [self detach];
  }
  [super willRemoveSubview:subview];
}

/// A transaction can unmount the scroll view from deeper inside this view (`cond ? <ScrollA /> : <ScrollB />` inside a
/// nested view), which `-willRemoveSubview:` doesn't hear about, and Fabric recycles it straight away: it's put back as
/// it was once the transaction has mounted. One mounted in its place is picked up the same way.
- (void)mountingTransactionDidMount:(const MountingTransaction &)transaction
               withSurfaceTelemetry:(const SurfaceTelemetry &)surfaceTelemetry
{
  UIScrollView *scrollView = _scrollView;
  if (scrollView != nil && ![scrollView isDescendantOfView:self]) {
    [self detach];
  }
  if (_enabled && self.window != nil) {
    UIScrollView *found = [self findScrollView];
    if (found != _scrollView || found.superview != _container || [self findContentViewInScrollView:found] != _content) {
      [self detach];
      [self setNeedsLayout];
    }
  }
}

- (void)prepareForRecycle
{
  [super prepareForRecycle];
  [self detach];
}

/// Fabric deletes this view (it's never recycled): the scroll view inside it is recycled.
- (void)invalidate
{
  [super invalidate];
  [self detach];
}

- (void)observeWindowTraits
{
  if (_observedWindow == self.window) {
    return;
  }
  [self stopObservingWindowTraits];
  UIWindow *window = self.window;
  _observedWindow = window;
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
  if (@available(iOS 27.1, *)) {
    if (window != nil) {
      __weak __typeof(self) weakSelf = self;
      _windowTraitRegistration =
          [window registerForTraitChanges:UITraitCollection.systemTraitsAffectingVerticalBarEdge
                              withHandler:^(__kindof id<UITraitEnvironment> _Nonnull traitEnvironment,
                                            UITraitCollection *_Nonnull previousCollection) {
                                (void)traitEnvironment;
                                (void)previousCollection;
                                [weakSelf setNeedsLayout];
                              }];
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

#pragma mark - Layout & bleed geometry

- (void)layoutSubviews
{
  [super layoutSubviews];
  if (!_enabled || self.window == nil) {
    if (_applied) {
      [self detach];
    }
    return;
  }
  UIScrollView *found = [self findScrollView];
  UIView *parent = found.superview;
  if (found == nil || parent == nil) {
    [self detach];
    return;
  }
  UIView *content = [self findContentViewInScrollView:found];
  if (found != _scrollView || parent != _container || content != _content) {
    [self detach];
    _scrollView = found;
    _container = parent;
    _content = content;
  }
  _bleed = [self verticalBarBleed];
  // Without the content view to shift back, bleeding left would pull rows under the vertical bar.
  if (_content == nil) {
    _bleed.left = 0;
  }
  [self applyBleed];
}

/// How far the vertical bar's safe area reaches past this view's edge when this view sits flush against the padding
/// its column added for it. Nothing else is bled into: not an app sidebar column and not a notch.
- (UIEdgeInsets)verticalBarBleed
{
  GSABleedSide side = [self verticalBarSide];
  if (side == GSABleedSideNone) {
    return UIEdgeInsetsZero;
  }
  for (UIView *view = self.superview; view != nil; view = view.superview) {
    CGFloat inset = side == GSABleedSideLeft ? view.safeAreaInsets.left : view.safeAreaInsets.right;
    if (inset > 0) {
      CGRect frame = [self convertRect:self.bounds toView:view];
      BOOL flush = side == GSABleedSideLeft
          ? fabs(CGRectGetMinX(frame) - (CGRectGetMinX(view.bounds) + inset)) < 0.5
          : fabs(CGRectGetMaxX(view.bounds) - inset - CGRectGetMaxX(frame)) < 0.5;
      if (!flush) {
        return UIEdgeInsetsZero;
      }
      return side == GSABleedSideLeft ? UIEdgeInsetsMake(0, inset, 0, 0) : UIEdgeInsetsMake(0, 0, 0, inset);
    }
  }
  return UIEdgeInsetsZero;
}

- (GSABleedSide)verticalBarSide
{
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 270100
  if (@available(iOS 27.1, *)) {
    // UIKit leaves `verticalBarEdge` unset in a split view's inspector column even though the bar overlaps it; the
    // flush check in `verticalBarBleed` still verifies that this view sits right against the bar's inset.
    UITraitCollection *traits = self.window.rootViewController.traitCollection ?: self.traitCollection;
    UIVerticalBarEdge edge = traits.verticalBarEdge;
    if (edge == UIVerticalBarEdgeUnspecified) {
      edge = self.traitCollection.verticalBarEdge;
    }
    BOOL rtl = self.effectiveUserInterfaceLayoutDirection == UIUserInterfaceLayoutDirectionRightToLeft;
    switch (edge) {
      case UIVerticalBarEdgeLeading:
        return rtl ? GSABleedSideRight : GSABleedSideLeft;
      case UIVerticalBarEdgeTrailing:
        return rtl ? GSABleedSideLeft : GSABleedSideRight;
      default:
        return GSABleedSideNone;
    }
  }
#endif
  return GSABleedSideNone;
}

/// Widening to the left would pull rows under the vertical bar. Instead of mutating `contentOffset` (which React
/// Native rewrites on its own layout passes), shifting the content view's `bounds.origin.x` keeps rows inside the safe
/// area because React Native only sets the content view's `frame`.
- (void)applyBleed
{
  UIScrollView *scrollView = _scrollView;
  UIView *container = _container;
  UIView *content = _content;
  BOOL bleeding = !UIEdgeInsetsEqualToEdgeInsets(_bleed, UIEdgeInsetsZero);
  if (!bleeding && !_applied) {
    return;
  }
  // Keep the host's original margins, vertical frame and existing horizontal content adjustment.
  if (scrollView != nil) {
    CGRect frame = scrollView.frame;
    const BOOL flex = (scrollView.autoresizingMask & UIViewAutoresizingFlexibleWidth) != 0;
    const CGFloat resizedBy = flex && container != nil ? container.bounds.size.width - _lastContainerWidth : 0;
    _lastContainerWidth = container.bounds.size.width;
    frame.origin.x = _scrollX.apply(frame.origin.x, -_bleed.left);
    frame.size.width = _scrollWidth.apply(frame.size.width, _bleed.left + _bleed.right, resizedBy);
    if (!CGRectEqualToRect(scrollView.frame, frame)) {
      scrollView.frame = frame;
    }
  }
  if (content != nil) {
    CGRect contentBounds = content.bounds;
    contentBounds.origin.x = _contentX.apply(contentBounds.origin.x, -_bleed.left);
    if (!CGRectEqualToRect(content.bounds, contentBounds)) {
      content.bounds = contentBounds;
    }
  }
  if (!bleeding) {
    if (_unclippedContainer && !container.layer.masksToBounds) {
      container.layer.masksToBounds = YES;
    }
    _unclippedContainer = NO;
  } else if (container.layer.masksToBounds) {
    // The scroll view's wrapper clips to its own bounds, which would clip the widened scroll view back; the scroll
    // view itself still clips its content.
    _unclippedContainer = YES;
    container.layer.masksToBounds = NO;
  }
  _applied = bleeding;
}

- (void)detach
{
  _bleed = UIEdgeInsetsZero;
  [self applyBleed];
  _scrollX = {};
  _scrollWidth = {};
  _contentX = {};
  _scrollView = nil;
  _container = nil;
  _content = nil;
}

/// Fabric exposes the content wrapper directly. A custom scroll view can have unrelated plain UIView children.
- (nullable UIView *)findContentViewInScrollView:(UIScrollView *)scrollView
{
  UIView *host = scrollView.superview;
  if (![host isKindOfClass:RCTScrollViewComponentView.class]) {
    return nil;
  }
  UIView *content = ((RCTScrollViewComponentView *)host).containerView;
  return content.superview == scrollView ? content : nil;
}

/// The scroll view sits a fixed few levels down (wrapper, React Native's scroll view component); never walk into a
/// scroll view's own content.
- (nullable UIScrollView *)findScrollView
{
  NSArray<UIView *> *level = self.subviews;
  for (int depth = 0; depth < 4 && level.count > 0; depth++) {
    NSMutableArray<UIView *> *next = [NSMutableArray array];
    for (UIView *view in level) {
      if ([view isKindOfClass:UIScrollView.class]) {
        return (UIScrollView *)view;
      }
      [next addObjectsFromArray:view.subviews];
    }
    level = next;
  }
  return nil;
}

@end
