#import "GSASafeAreaView.h"

#import "GSAOwners.h"
#import "GSAPaddingAxis.h"
#import "GSAProviderView.h"
#import "GSAWindowObserver.h"

// React Native's mounting headers have doc comments that warn under -Wdocumentation.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdocumentation-deprecated-sync"
#import <React/RCTMountingTransactionObserving.h>
#pragma clang diagnostic pop
#import <react/renderer/components/GranularSafeAreasSpec/ComponentDescriptors.h>
#import <react/renderer/components/GranularSafeAreasSpec/EventEmitters.h>
#import <react/renderer/components/GranularSafeAreasSpec/Props.h>

#include "GSAInsets.h"

using namespace facebook::react;

/// Changes smaller than this are rounding noise from the coordinate conversions, not movement.
static const CGFloat GSAEpsilon = 0.25;

/// `value`, or 0 when it isn't a number: props come straight from JS, and a NaN or an infinity would end up in the
/// layer's transform.
static CGFloat GSAFinite(CGFloat value)
{
  return isfinite(value) ? value : 0;
}

/// The regions in `source`, leaving out any that can't be placed.
template <typename T>
static std::vector<GSARegion> GSARegionsFrom(const std::vector<T> &source)
{
  std::vector<GSARegion> regions;
  regions.reserve(source.size());
  for (const auto &region : source) {
    if (!isfinite(region.x) || !isfinite(region.y) || !isfinite(region.width) || !isfinite(region.height)) {
      continue;
    }
    regions.push_back({
        CGRectMake(region.x, region.y, region.width, region.height),
        region.edge,
        region.side,
        region.owner,
        region.band,
        region.owner == 0,
    });
  }
  return regions;
}

/// Replaces `regions` with the ones in `source` when they differ, and says whether they did. Animated and Reanimated
/// update props on every frame with the same regions, and fresh regions don't know yet which of them cover the view.
template <typename T>
static BOOL GSAUpdateRegions(std::vector<GSARegion> &regions, const std::vector<T> &source)
{
  BOOL same = source.size() == regions.size();
  for (size_t i = 0; same && i < source.size(); i++) {
    const auto &next = source[i];
    const auto &old = regions[i];
    same = CGRectEqualToRect(CGRectMake(next.x, next.y, next.width, next.height), old.frame) &&
        next.edge == old.edge && next.side == old.side && next.owner == old.owner && next.band == old.band;
  }
  if (!same) {
    regions = GSARegionsFrom(source);
  }
  return !same;
}

static BOOL GSAInsetsClose(UIEdgeInsets a, UIEdgeInsets b)
{
  return fabs(a.top - b.top) < GSAEpsilon && fabs(a.right - b.right) < GSAEpsilon &&
      fabs(a.bottom - b.bottom) < GSAEpsilon && fabs(a.left - b.left) < GSAEpsilon;
}

/// The axes a scroll view moves its content along. React Native's vertical scroll views always bounce vertically and
/// horizontal ones horizontally, so this holds even while the content fits.
static int GSAScrollAxes(UIScrollView *scrollView)
{
  if (!scrollView.scrollEnabled) {
    return 0;
  }
  const CGSize content = scrollView.contentSize;
  const CGSize size = scrollView.bounds.size;
  int axes = 0;
  if (scrollView.alwaysBounceVertical || content.height > size.height + 0.5) {
    axes |= GSAVertical;
  }
  if (scrollView.alwaysBounceHorizontal || content.width > size.width + 0.5) {
    axes |= GSAHorizontal;
  }
  return axes;
}

/// `rect`, in `view`'s coordinates, in its window's, as laid out: React Native's views where React Native put them,
/// without the transforms React Native gives them (that's how animations move things around for a while), and UIKit's
/// views (containers, sheets, scroll views) wherever UIKit has them.
static CGRect GSALaidOutRectInWindow(CGRect rect, UIView *view)
{
  for (UIView *current = view; current.superview != nil; current = current.superview) {
    if ([current isKindOfClass:RCTViewComponentView.class]) {
      CALayer *layer = current.layer;
      const CGRect bounds = layer.bounds;
      rect.origin.x += layer.position.x - layer.anchorPoint.x * bounds.size.width - bounds.origin.x;
      rect.origin.y += layer.position.y - layer.anchorPoint.y * bounds.size.height - bounds.origin.y;
    } else {
      rect = [current convertRect:rect toView:current.superview];
    }
  }
  return rect;
}

/// Where `rect`, in `view`'s coordinates, is in `space`: as laid out (see `GSALaidOutRectInWindow`), or as drawn right
/// now, transforms included.
static CGRect GSAConvertRect(CGRect rect, UIView *view, UIView *space, BOOL laidOut)
{
  if (!laidOut) {
    return [view convertRect:rect toView:space];
  }
  const CGRect inWindow = GSALaidOutRectInWindow(rect, view);
  const CGPoint spaceOrigin = GSALaidOutRectInWindow(space.bounds, space).origin;
  return CGRectOffset(inWindow, -spaceOrigin.x, -spaceOrigin.y);
}

/// Whether the sheet or modal `view` is in is being presented. Unlike other transitions, a presentation puts its views
/// where they'll rest from the start, and animates them in from there.
static BOOL GSAIsBeingPresented(UIView *view)
{
  UIResponder *responder = view;
  while (responder != nil && ![responder isKindOfClass:UIViewController.class]) {
    responder = responder.nextResponder;
  }
  UIViewController *controller = (UIViewController *)responder;
  while (controller.parentViewController != nil) {
    controller = controller.parentViewController;
  }
  return controller.isBeingPresented;
}

@interface GSASafeAreaView () <RCTMountingTransactionObserving, GSABeforeCommitUpdating>
@end

@implementation GSASafeAreaView {
  std::vector<GSARegion> _regions;
  std::vector<GSARegion> _bands;
  std::vector<GSARegion> _coverage;
  int _edges;
  BOOL _granular;
  BOOL _dynamic;
  BOOL _applyOffset;
  BOOL _offsetMode;
  BOOL _guardPadding;
  GSAPaddingAxis _horizontalPadding;
  GSAPaddingAxis _verticalPadding;
  CGRect _paddingVisible;
  BOOL _reportInsets;
  BOOL _underlying;
  UIEdgeInsets _margins;
  UIEdgeInsets _paddings;
  CGFloat _spacing;
  /// `<SafeAreaView accessory>`: the id this view registers under as a region owner, and where it last said it's drawn.
  NSInteger _ownerId;
  CGRect _reportedAccessoryFrame;
  BOOL _accessoryShown;
  BOOL _accessoryReported;

  /// The scope the regions are in, which JS took them from: the view measures itself in that space (see
  /// `+[GSAProviderView spaceForScopeId:surfaceId:window:offset:bounds:]`). 0 for the window.
  NSInteger _scopeId;
  /// Dynamic views: observes the views between this one and the provider (or the window). Stopped when this view leaves
  /// the window.
  GSAAncestorObserver *_Nullable _ancestors;
  /// Whether an ancestor moved since the view last measured.
  BOOL _needsMeasure;

  /// The insets the view has: what JS measured from React Native's layout until the view has measured itself.
  UIEdgeInsets _insets;
  /// Offset mode: the translation applied, the layer transform it was applied on top of, and the result.
  CGPoint _offset;
  CATransform3D _baseTransform;
  CATransform3D _appliedTransform;
  /// The insets last sent to JS.
  UIEdgeInsets _reportedInsets;
  BOOL _reported;
  /// Whether the view has measured itself yet. Until it has, it uses what JS measured from React Native's layout.
  BOOL _measured;
  /// The transition a static view is waiting for.
  __weak id<UIViewControllerTransitionCoordinator> _awaitedTransition;
  /// Whether the view has been in a window before, so coming back to one is told apart from mounting.
  BOOL _wasInWindow;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<GranularSafeAreaViewComponentDescriptor>();
}

// A recycled view would carry its translation and its observers into its next use.
+ (BOOL)shouldBeRecycled
{
  return NO;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const GranularSafeAreaViewProps>();
    _props = defaultProps;
    _edges = GSATop | GSARight | GSABottom | GSALeft;
    _baseTransform = CATransform3DIdentity;
    _appliedTransform = CATransform3DIdentity;
    // Knows where the run loop is by the time an ancestor first moves, which can be while Core Animation commits.
    GSAObserveRunLoop();
  }
  return self;
}

- (void)dealloc
{
  [self stopObserving];
  GSAUnregisterOwner(self);
}

#pragma mark - React Native

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
  const auto &newProps = *std::static_pointer_cast<const GranularSafeAreaViewProps>(props);
  BOOL coversChanged = newProps.underlying != _underlying;
  _underlying = newProps.underlying;
  coversChanged = GSAUpdateRegions(_regions, newProps.regions) || coversChanged;
  coversChanged = GSAUpdateRegions(_bands, newProps.bands) || coversChanged;
  coversChanged = GSAUpdateRegions(_coverage, newProps.coverage) || coversChanged;
  if (coversChanged || _edges != newProps.edges || _guardPadding != newProps.guardPadding ||
      _granular != newProps.granular || _dynamic != newProps.dynamic || _scopeId != newProps.scopeId) {
    _horizontalPadding = {};
    _verticalPadding = {};
  }
  _guardPadding = newProps.guardPadding;
  _offsetMode = newProps.offsetMode;
  _edges = newProps.edges;
  _granular = newProps.granular;
  if (_scopeId != newProps.scopeId) {
    _scopeId = newProps.scopeId;
    _accessoryReported = NO;
  }
  if (newProps.ownerId != _ownerId) {
    _ownerId = newProps.ownerId;
    GSARegisterOwner(_ownerId, [self scopeSurfaceId], self);
    _accessoryReported = NO;
    [self stopObserving];
  }
  _margins = UIEdgeInsetsMake(
      GSAFinite(newProps.margins.top),
      GSAFinite(newProps.margins.left),
      GSAFinite(newProps.margins.bottom),
      GSAFinite(newProps.margins.right));
  _paddings = UIEdgeInsetsMake(
      GSAFinite(newProps.paddings.top),
      GSAFinite(newProps.paddings.left),
      GSAFinite(newProps.paddings.bottom),
      GSAFinite(newProps.paddings.right));
  _spacing = MAX(0.0, GSAFinite(newProps.spacing));
  if (newProps.reportInsets != _reportInsets) {
    _reportInsets = newProps.reportInsets;
    _reported = _reported && !_measured;
  }
  _applyOffset = newProps.applyOffset;
  if (!_measured) {
    // Start from what JS measured from React Native's layout, so the first frame is right even before this view can
    // measure itself (in a screen that is still transitioning in).
    const auto &initial = newProps.initialInsets;
    _insets = UIEdgeInsetsMake(
        GSAFinite(initial.top), GSAFinite(initial.left), GSAFinite(initial.bottom), GSAFinite(initial.right));
    _reportedInsets = _insets;
    _reported = YES;
  }
  if (newProps.dynamic != _dynamic) {
    _dynamic = newProps.dynamic;
    if (!_dynamic) {
      [self stopObserving];
    }
  }

  [super updateProps:props oldProps:oldProps];
  if (coversChanged) {
    // The view can measure before the transaction has mounted (an ancestor moving), so it never goes without knowing
    // which app UI covers it. The transaction refreshes this once every view is in place.
    [self updateCovers:_regions];
    [self updateCovers:_bands];
    [self updateCovers:_coverage];
  }
  // Everything else is measured once the transaction has mounted, when every ancestor is in its new place.
}

- (void)finalizeUpdates:(RNComponentViewUpdateMask)updateMask
{
  [super finalizeUpdates:updateMask];
  // Every update ends here: a mounting transaction's, after React Native has applied a new `transform` prop or
  // re-resolved it for a new size, and the ones Animated and Reanimated make on the UI thread, which write the layer's
  // transform after `-updateProps:oldProps:`. Put the translation back on top of whatever transform the layer has now,
  // or take it off when the view no longer applies one.
  [self applyOffset:_applyOffset ? GSAOffsetForInsets(_insets) : CGPointZero];
}

- (void)updateEventEmitter:(const EventEmitter::Shared &)eventEmitter
{
  [super updateEventEmitter:eventEmitter];
  if (_ownerId != 0) {
    GSARegisterOwner(_ownerId, [self scopeSurfaceId], self);
    _accessoryReported = NO;
  }
  // A new emitter hasn't been told anything yet, unless it's the first: JS started from the same insets.
  if (_measured) {
    _reported = NO;
  }
}

/// Called after every mounting transaction in the surface. Any of them can move this view without touching it: an
/// ancestor resized or moved, items inserted above it, new regions.
- (void)mountingTransactionDidMount:(const MountingTransaction &)transaction
               withSurfaceTelemetry:(const SurfaceTelemetry &)surfaceTelemetry
{
  [self refresh];
}

#pragma mark - Change sources

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  if (self.window != nil) {
    if (_wasInWindow) {
      // Coming back (a full-screen modal dismissed, a screen popped back to, a tab selected again) can bring back bars
      // that left the window with it, and nothing else reports those. The views coming back together share one scan.
      // Mounting needs none of this: JS asks for a scan when views mount.
      [[GSAProviderView providerForScopeId:_scopeId surfaceId:[self scopeSurfaceId]] refresh];
      [[GSAWindowObserver shared] refresh];
    }
    _wasInWindow = YES;
    [self refresh];
  } else {
    [self stopObserving];
    [self reportAccessoryFrame:CGRectNull];
    _accessoryReported = NO;
  }
}

- (void)invalidate
{
  [self stopObserving];
  GSAUnregisterOwner(self);
  [super invalidate];
}

/// A dynamic view's ancestor moved, scrolled or changed its transform. The view measures once, just before Core
/// Animation commits, so it's in its new place in the same frame without measuring once per change: a frame being set
/// changes an ancestor's bounds, then its position, and the geometry in between is neither where it was nor where it's
/// going. During a mounting transaction, the measurement at its end covers it.
- (void)ancestorMoved
{
  // A transaction's refresh consumes this dirty bit. No balanced callbacks are required from a deleted view.
  if (GSAIsCommitting() && _ownerId == 0) {
    // Laid out by UIKit while Core Animation commits: only measuring straight away is still in this frame.
    [self measure];
    return;
  }
  _needsMeasure = YES;
  GSAUpdateBeforeCommit(self);
}

- (void)updateBeforeCommit
{
  if (!_needsMeasure) {
    return;
  }
  if (!_dynamic && _ownerId != 0 && self.window != nil) {
    _needsMeasure = NO;
    CGPoint offset;
    CGRect bounds;
    UIView *space = [GSAProviderView spaceForScopeId:_scopeId
                                           surfaceId:[self scopeSurfaceId]
                                              window:self.window
                                              offset:&offset
                                              bounds:&bounds];
    if (space != nil) {
      [self reportAccessoryIn:space offset:offset bounds:bounds];
    } else {
      [self reportAccessoryFrame:CGRectNull];
    }
    return;
  }
  [self measure];
}

#pragma mark - Measuring

/// The surface this view is in, which tells its scope apart from another React Native instance's with the same id.
- (NSInteger)scopeSurfaceId
{
  return [GSAProviderView surfaceIdForEventEmitter:_eventEmitter];
}

/// Works out which app UI is drawn on top of this view, and for a dynamic view observes everything between it and the
/// space it's measured in. Then measures. A walk up the superview chain, cheap enough for every transaction.
- (void)refresh
{
  UIWindow *window = self.window;
  if (window == nil) {
    return;
  }
  [self updateCovers:_regions];
  [self updateCovers:_bands];
  [self updateCovers:_coverage];
  if (_dynamic || _ownerId != 0) {
    // An accessory must also follow its own appearance and clipping above the provider, even in static mode.
    GSAProviderView *provider = [GSAProviderView providerForScopeId:_scopeId surfaceId:[self scopeSurfaceId]];
    if (_ancestors == nil) {
      __weak __typeof(self) weakSelf = self;
      _ancestors = [[GSAAncestorObserver alloc] initWithAppearance:_ownerId != 0
                                                          onChange:^(BOOL scrolled) {
                                                            [weakSelf ancestorMoved];
                                                          }];
    }
    [_ancestors observeFrom:_ownerId != 0 ? self : self.superview until:_ownerId != 0 ? nil : (provider ?: window)];
  }
  [self measure];
}

/// Which regions can cover this view: system UI always; app UI when its view is drawn on top of this one (a sheet
/// isn't covered by the tab bar of the screen beneath it), or, with `underlying`, whenever it's drawn at all.
- (void)updateCovers:(std::vector<GSARegion> &)regions
{
  for (auto &region : regions) {
    if (region.owner == 0) {
      region.covers = true;
      continue;
    }
    UIView *owner = GSAOwnerView(region.owner, [self scopeSurfaceId]);
    // Two accessories cannot both move out of each other's way. The one drawn above always wins.
    const BOOL includeBelow = _underlying && !(_ownerId != 0 && [owner isKindOfClass:GSASafeAreaView.class]);
    const bool covers = owner != nil && !CGRectIsNull(GSAVisibleFrame(owner)) &&
        (includeBelow ? owner.window == self.window && !GSAAreRelated(owner, self) : GSAIsDrawnAbove(owner, self));
    if (covers != region.covers) {
      region.covers = covers;
      _horizontalPadding = {};
      _verticalPadding = {};
    }
  }
}

/// Measures where the view is in the space its regions are in and applies the insets it needs there.
- (void)measure
{
  _needsMeasure = NO;
  UIView *superview = self.superview;
  UIWindow *window = self.window;
  if (superview == nil || window == nil) {
    return;
  }
  // The regions are in the space of the scope JS took them from: measured in `space`, then moved by `offset` into the
  // scope's coordinates, where it's `spaceBounds`. While that scope can't be placed, the view keeps what it has rather
  // than measure itself somewhere its regions aren't.
  CGPoint offset;
  CGRect spaceBounds;
  UIView *space = [GSAProviderView spaceForScopeId:_scopeId
                                         surfaceId:[self scopeSurfaceId]
                                            window:window
                                            offset:&offset
                                            bounds:&spaceBounds];
  if (space == nil) {
    [self reportAccessoryFrame:CGRectNull];
    return;
  }
  // A static view is measured as laid out, so where an animation has it for the moment doesn't count. A dynamic view
  // follows what's on screen.
  const BOOL laidOut = !_dynamic;
  // While a screen transitions, things are only where they'll be once it's done, so a static view keeps what it has
  // (on mount, what JS measured from React Native's layout) and measures when it's over. A sheet or modal being
  // presented is the exception: its views are where they'll rest from the start, so it measures straight away, while
  // the sheet is still sliding in. So is a rotation, fold or window resize, so `offset` views move along with it
  // instead of snapping once it ends.
  if (!_dynamic) {
    id<UIViewControllerTransitionCoordinator> transition = GSATransitionCoordinator(self);
    if (transition != nil) {
      [self waitForTransition:transition];
      if (!GSAIsBeingPresented(self) && !GSAIsSizeTransition(transition)) {
        [self reportAccessoryIn:space offset:offset bounds:spaceBounds];
        return;
      }
    }
  }
  // As laid out: without the view's own transform, so animating it never feeds back into its insets, and without the
  // margin JS gave it.
  CALayer *layer = self.layer;
  const CGSize size = layer.bounds.size;
  const CGPoint position = layer.position;
  const CGPoint anchor = layer.anchorPoint;
  const CGRect frame = CGRectMake(
      position.x - anchor.x * size.width - _margins.left,
      position.y - anchor.y * size.height - _margins.top,
      size.width + _margins.left + _margins.right,
      size.height + _margins.top + _margins.bottom);
  CGRect rect = CGRectOffset(GSAConvertRect(frame, superview, space, laidOut), -offset.x, -offset.y);

  // One walk up to the space (the window, for a view outside its scope's provider): where the view can be seen
  // (inside every clipping ancestor: a scroll view, a sheet, `overflow: hidden`), and the scroll views around it.
  //
  // A static view's position along a scroll axis isn't fixed, and neither is that of a clip that scrolls along with it
  // (a list row, a rounded card). Such a clip is stretched along the axis, so only the scroll view's own bounds count
  // there: otherwise a row would only avoid what's beside wherever it was last laid out. In a pager, the view and the
  // clips that page with it are measured where the page comes to rest. A dynamic view follows what's on screen, so it
  // takes every clip where it is right now.
  CGRect clip = CGRectNull;
  BOOL clipped = NO;
  int axes = 0;
  for (UIView *view = superview; view != nil && view != space; view = view.superview) {
    if ([view isKindOfClass:UIScrollView.class]) {
      UIScrollView *scrollView = (UIScrollView *)view;
      const int scrollAxes = GSAScrollAxes(scrollView);
      if (scrollAxes != 0 && scrollView.pagingEnabled) {
        // A pager's content comes to rest on a page, so it's measured where it will rest, like content that doesn't
        // scroll. A dynamic view follows it as it moves instead.
        if (!_dynamic) {
          const CGPoint shift = [self restingShiftInPager:scrollView
                                                     axes:scrollAxes
                                              pagerOffset:GSAConvertRect(frame, superview, scrollView, YES)];
          rect = CGRectOffset(rect, shift.x, shift.y);
          if (clipped && !CGRectIsNull(clip)) {
            clip = CGRectOffset(clip, shift.x, shift.y);
          }
        }
      } else if (scrollAxes != 0) {
        axes |= scrollAxes;
        if (!_dynamic && clipped && !CGRectIsNull(clip)) {
          if ((scrollAxes & GSAVertical) != 0) {
            clip.origin.y = CGRectGetMinY(spaceBounds);
            clip.size.height = CGRectGetHeight(spaceBounds);
          }
          if ((scrollAxes & GSAHorizontal) != 0) {
            clip.origin.x = CGRectGetMinX(spaceBounds);
            clip.size.width = CGRectGetWidth(spaceBounds);
          }
        }
      }
    }
    if (view.clipsToBounds || view.layer.masksToBounds) {
      const CGRect bounds = CGRectOffset(GSAConvertRect(view.bounds, view, space, laidOut), -offset.x, -offset.y);
      clip = clipped ? CGRectIntersection(clip, bounds) : bounds;
      clipped = YES;
    }
  }
  const CGRect visible = clipped ? CGRectIntersection(spaceBounds, clip) : spaceBounds;

  const auto policy = GSAApplyScrollPolicy(rect, visible, axes, _edges, _dynamic, _granular);
  // A static view entirely out of view (a screen navigation moved away) keeps what it has: it isn't laid out there.
  if (!_dynamic && CGRectIsEmpty(CGRectIntersection(rect, visible))) {
    [self reportAccessoryIn:space offset:offset bounds:spaceBounds];
    return;
  }
  _measured = YES;
  // Branch around the call. A conditional between a vector and a temporary would copy the dynamic vector.
  auto solve = [&](const std::vector<GSARegion> &obstacles) {
    return GSAInsetsForElement(rect, visible, obstacles, policy.edgeBits, policy.ignored, _paddings, _spacing, _offsetMode);
  };
  UIEdgeInsets next = policy.useRegions ? solve(_regions) : solve(GSABandsThatCover(_bands, _coverage, visible, _spacing));
  if (_guardPadding) {
    if (!CGRectEqualToRect(_paddingVisible, visible)) {
      _horizontalPadding = {};
      _verticalPadding = {};
      _paddingVisible = visible;
    }
    const auto &padding = _layoutMetrics.contentInsets;
    if (_horizontalPadding.update(CGRectGetMinX(rect), CGRectGetMaxX(rect), padding.left, padding.right, 0.5)) {
      next.left = _insets.left;
      next.right = _insets.right;
    }
    if (_verticalPadding.update(CGRectGetMinY(rect), CGRectGetMaxY(rect), padding.top, padding.bottom, 0.5)) {
      next.top = _insets.top;
      next.bottom = _insets.bottom;
    }
  }
  [self applyInsets:next];
  [self reportAccessoryIn:space offset:offset bounds:spaceBounds];
}

- (void)reportAccessoryIn:(UIView *)space offset:(CGPoint)offset bounds:(CGRect)bounds
{
  if (_ownerId == 0) {
    return;
  }
  CGRect frame = GSAVisibleFrame(self);
  if (!CGRectIsNull(frame)) {
    frame = [space convertRect:frame fromView:self.window];
    frame = CGRectIntersection(bounds, CGRectOffset(frame, -offset.x, -offset.y));
  }
  [self reportAccessoryFrame:frame];
}

/// `<SafeAreaView accessory>`: tells JS where the view is drawn, for the region it takes, or `CGRectNull` when it isn't.
- (void)reportAccessoryFrame:(CGRect)frame
{
  if (_ownerId == 0 || _eventEmitter == nullptr) {
    return;
  }
  const BOOL shown = !CGRectIsEmpty(frame);
  if (_accessoryReported && shown == _accessoryShown &&
      (!shown ||
       (fabs(frame.origin.x - _reportedAccessoryFrame.origin.x) < GSAEpsilon &&
        fabs(frame.origin.y - _reportedAccessoryFrame.origin.y) < GSAEpsilon &&
        fabs(frame.size.width - _reportedAccessoryFrame.size.width) < GSAEpsilon &&
        fabs(frame.size.height - _reportedAccessoryFrame.size.height) < GSAEpsilon))) {
    return;
  }
  _accessoryReported = YES;
  _accessoryShown = shown;
  _reportedAccessoryFrame = shown ? frame : CGRectZero;
  std::static_pointer_cast<const GranularSafeAreaViewEventEmitter>(_eventEmitter)
      ->onAccessoryChange({
          .visible = (bool)shown,
          .x = shown ? frame.origin.x : 0,
          .y = shown ? frame.origin.y : 0,
          .width = shown ? frame.size.width : 0,
          .height = shown ? frame.size.height : 0,
      });
}

- (void)waitForTransition:(id<UIViewControllerTransitionCoordinator>)transition
{
  if (transition == _awaitedTransition) {
    return;
  }
  _awaitedTransition = transition;
  __weak __typeof(self) weakSelf = self;
  BOOL waiting = [transition animateAlongsideTransition:nil
                                             completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                                               __typeof(self) strongSelf = weakSelf;
                                               if (strongSelf != nil) {
                                                 strongSelf->_awaitedTransition = nil;
                                                 [strongSelf refresh];
                                               }
                                             }];
  if (!waiting) {
    // Not animated: it's over by the next turn of the run loop.
    _awaitedTransition = nil;
    dispatch_async(dispatch_get_main_queue(), ^{
      [weakSelf refresh];
    });
  }
}

/// How far the view moves once `pager` comes to rest on the page that holds the view's center. `inPager` is the view's
/// frame in the pager's content.
- (CGPoint)restingShiftInPager:(UIScrollView *)pager axes:(int)axes pagerOffset:(CGRect)inPager
{
  const CGSize page = pager.bounds.size;
  const CGPoint offset = pager.contentOffset;
  CGPoint shift = CGPointZero;
  if ((axes & GSAHorizontal) != 0 && page.width > 0) {
    shift.x = offset.x - floor(CGRectGetMidX(inPager) / page.width) * page.width;
  }
  if ((axes & GSAVertical) != 0 && page.height > 0) {
    shift.y = offset.y - floor(CGRectGetMidY(inPager) / page.height) * page.height;
  }
  return shift;
}

- (void)applyInsets:(UIEdgeInsets)insets
{
  _insets = insets;
  [self applyOffset:_applyOffset ? GSAOffsetForInsets(insets) : CGPointZero];
  if (_reportInsets) {
    [self reportInsets:insets];
  }
}

/// Translates the view by `offset` on top of the transform React Native gave it. The translation comes last, so it is
/// in the parent's units even when the view scales or rotates.
- (void)applyOffset:(CGPoint)offset
{
  CATransform3D current = self.layer.transform;
  const BOOL ours = CATransform3DEqualToTransform(current, _appliedTransform);
  if (ours && fabs(offset.x - _offset.x) < GSAEpsilon && fabs(offset.y - _offset.y) < GSAEpsilon) {
    return;
  }
  if (!ours) {
    // A new `transform` prop or Animated set the layer's transform since: that's the base now.
    _baseTransform = current;
  }
  CATransform3D next = offset.x == 0 && offset.y == 0
      ? _baseTransform
      : CATransform3DConcat(_baseTransform, CATransform3DMakeTranslation(offset.x, offset.y, 0));
  _offset = offset;
  _appliedTransform = next;
  if (!CATransform3DEqualToTransform(current, next)) {
    self.layer.transform = next;
  }
}

/// Padding and margin change layout, which only React Native can do, so JS applies them.
- (void)reportInsets:(UIEdgeInsets)insets
{
  if (_eventEmitter == nullptr || (_reported && GSAInsetsClose(insets, _reportedInsets))) {
    return;
  }
  _reported = YES;
  _reportedInsets = insets;
  std::static_pointer_cast<const GranularSafeAreaViewEventEmitter>(_eventEmitter)
      ->onInsetsChange({
          .top = insets.top,
          .right = insets.right,
          .bottom = insets.bottom,
          .left = insets.left,
      });
}

#pragma mark - Observing (dynamic views)

- (void)stopObserving
{
  [_ancestors stop];
  _ancestors = nil;
  _needsMeasure = NO;
}

@end
