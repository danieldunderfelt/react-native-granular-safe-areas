#import "GSAAnchorView.h"

#import "GSAGlassButton.h"
#import "GSAMetrics.h"
#import "GSAOwners.h"
#import "GSAProviderView.h"

#import <QuartzCore/QuartzCore.h>
#import <React/RCTConversions.h>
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

static NSHashTable<GSAAnchorView *> *GSAAllAnchors(void)
{
  static NSHashTable<GSAAnchorView *> *anchors;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    anchors = [NSHashTable weakObjectsHashTable];
  });
  return anchors;
}

static NSUInteger GSANextAnchorOrder = 1;

/// Where a shown button was last taken out of its host, and when. A button that appears in the same spot right after
/// (its header remounted when the screen's content loaded, say) takes its place, so it doesn't animate in.
static __weak UIWindow *GSARemovedButtonWindow;
static CGRect GSARemovedButtonFrame;
static CFTimeInterval GSARemovedButtonTime;

@interface GSAAnchorView () <RCTGranularSafeAreaAnchorViewProtocol,
                             RCTMountingTransactionObserving,
                             GSABeforeCommitUpdating>
+ (void)resolveSharedHostVisibility;
@end

/// A mount can lay out every anchor. Resolve all sibling pairs once after their hosts are in place.
@interface GSAAnchorVisibilityUpdate : NSObject <GSABeforeCommitUpdating>
@end

@implementation GSAAnchorVisibilityUpdate
- (void)updateBeforeCommit
{
  [GSAAnchorView resolveSharedHostVisibility];
}
@end

static UIViewController *_Nullable GSAViewControllerForView(UIView *view)
{
  UIView *screen = GSAScreenView(view);
  return screen != nil ? (UIViewController *)screen.nextResponder : nil;
}

static BOOL GSAIsDescendantViewController(UIViewController *controller, UIViewController *ancestor)
{
  for (UIViewController *current = controller; current != nil; current = current.parentViewController) {
    if (current == ancestor) {
      return YES;
    }
  }
  return NO;
}

/// Whether a modal or sheet is currently presented over `anchor`'s view controller (and `anchor` is not inside that
/// presented modal).
static BOOL GSAHasPresentedModalOver(UIView *anchor)
{
  UIViewController *vc = GSAViewControllerForView(anchor);
  for (UIViewController *current = vc; current != nil; current = current.parentViewController) {
    UIViewController *presented = current.presentedViewController;
    if (presented != nil && !GSAIsDescendantViewController(vc, presented)) {
      return YES;
    }
  }
  return NO;
}

/// Whether the screen `anchor` is in is showing: in a window, neither hidden nor fully transparent through any of its
/// ancestors (`opacity: 0`, `display: 'none'`), and drawn inside the window and any clipping ancestors (so a screen
/// slid off screen with `translateY` or collapsed with `scale: 0` stops owning the system back button). During a UIKit
/// transition or active fade-out animation the screen still counts as showing and is re-checked once it finishes.
static BOOL GSAIsShowing(UIView *anchor, CFTimeInterval *_Nullable outPendingFade)
{
  if (outPendingFade != NULL) {
    *outPendingFade = 0;
  }
  UIWindow *window = anchor.window;
  if (window == nil || anchor.hidden) {
    return NO;
  }
  for (UIView *view = anchor.superview; view != nil; view = view.superview) {
    if (view.hidden || view.layer.hidden) {
      return NO;
    }
    if (view.layer.opacity < 0.01) {
      CALayer *presentation = view.layer.presentationLayer;
      if (presentation != nil && presentation.opacity >= 0.01 && view.layer.animationKeys.count > 0) {
        if (outPendingFade != NULL) {
          CFTimeInterval duration = 0.25;
          for (NSString *key in view.layer.animationKeys) {
            CAAnimation *anim = [view.layer animationForKey:key];
            if (anim != nil && anim.duration > duration) {
              duration = anim.duration;
            }
          }
          *outPendingFade = MAX(*outPendingFade, duration);
        }
      } else {
        return NO;
      }
    }
  }
  if (GSATransitionCoordinator(anchor) != nil) {
    return YES;
  }
  if (!CGRectIsEmpty(anchor.bounds) && !CGRectIsEmpty(window.bounds)) {
    const CGRect inWindow = [anchor convertRect:anchor.bounds toView:window];
    if (!CGRectIntersectsRect(inWindow, window.bounds)) {
      return NO;
    }
    for (UIView *view = anchor.superview; view != nil && view != window; view = view.superview) {
      if (view.clipsToBounds || view.layer.masksToBounds) {
        const CGRect clip = [view convertRect:view.bounds toView:window];
        if (!CGRectIntersectsRect(inWindow, clip)) {
          return NO;
        }
      }
    }
  }
  return YES;
}

@implementation GSAAnchorView {
  /// What JS currently believes. JS assumes "showing" until told otherwise, so the first frame is already right.
  BOOL _reportedInWindow;
  BOOL _reportedSlotOccupied;
  BOOL _reportedCanReleaseDisabled;
  BOOL _checkScheduled;
  BOOL _disableCheckScheduled;
  BOOL _disableCheckSettled;
  BOOL _pendingFadeCheckScheduled;
  CFTimeInterval _lastAncestorAnimationTime;
  NSUInteger _anchorOrder;
  /// Observes the views between this anchor and its window, so UI-thread animations (Reanimated, Animated's native
  /// driver, scrolling) that move, clip, hide or fade them update ownership without a React render.
  GSAAncestorObserver *_Nullable _ancestors;

  /// The screen's system back button, shown in the screen's root view so it moves and leaves with the screen.
  UIButton *_Nullable _button;
  __weak UIView *_screenHost;
  BOOL _hostedInScreen;
  BOOL _buttonShown;
  BOOL _buttonInteractive;
  CGRect _buttonFrame;
  CGRect _placedButtonFrame;
  NSString *_systemImage;
  NSString *_Nullable _label;
  NSInteger _ownerId;
  /// The scope `_buttonFrame` is in, which JS took it from: 0 for the window.
  NSInteger _scopeId;
  /// The transition the button waits for to be placed exactly.
  __weak id<UIViewControllerTransitionCoordinator> _awaitedTransition;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<GranularSafeAreaAnchorComponentDescriptor>();
}

// A recycled anchor would carry its button into another screen.
+ (BOOL)shouldBeRecycled
{
  return NO;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const GranularSafeAreaAnchorProps>();
    _props = defaultProps;
    _reportedInWindow = YES;
    _buttonInteractive = YES;
    _anchorOrder = GSANextAnchorOrder++;
    _systemImage = @"chevron.backward";
    self.userInteractionEnabled = NO;
    [GSAAllAnchors() addObject:self];
    // Knows where the run loop is by the time an ancestor first changes.
    GSAObserveRunLoop();
  }
  return self;
}

- (void)dealloc
{
  [self stopObserving];
  GSAUnregisterOwner(_button);
  [self removeButtonFromHost];
  _button = nil;
  [GSAAnchorView updateSharedHostVisibility];
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
  const auto &newProps = *std::static_pointer_cast<const GranularSafeAreaAnchorProps>(props);
  const auto &button = newProps.button;
  _scopeId = newProps.scopeId;
  _buttonShown = button.shown;
  const BOOL interactive = button.interactive;
  if (interactive != _buttonInteractive) {
    _buttonInteractive = interactive;
    _disableCheckSettled = NO;
    _reportedCanReleaseDisabled = NO;
    if (interactive) {
      _disableCheckScheduled = NO;
    }
  }
  _buttonFrame = CGRectMake(button.x, button.y, button.width, button.height);
  _systemImage = RCTNSStringFromStringNilIfEmpty(button.systemImage) ?: @"chevron.backward";
  _label = RCTNSStringFromStringNilIfEmpty(button.label);
  if (_label == nil) {
    _label = [_systemImage isEqualToString:@"xmark"]
        ? NSLocalizedString(@"Close", @"Accessibility label for dismissing a screen")
        : NSLocalizedString(@"Back", @"Accessibility label for returning to the previous screen");
  }
  if (button.ownerId != _ownerId) {
    GSAUnregisterOwner(_button);
    _ownerId = button.ownerId;
  }
  if (_button != nil) {
    GSAConfigureGlassButton(_button, _systemImage, _label);
    _button.userInteractionEnabled = _buttonInteractive;
    _button.isAccessibilityElement = _buttonInteractive;
    _button.accessibilityElementsHidden = !_buttonInteractive;
  }
  [super updateProps:props oldProps:oldProps];
  [self layoutButton];
}

#pragma mark - Being shown

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  if (self.window != nil) {
    [self updateObservedAncestors];
  } else {
    [self stopObserving];
  }
  [self reportIfChanged];
  [self layoutButton];
}

- (void)didMoveToSuperview
{
  [super didMoveToSuperview];
  if (self.superview == nil) {
    GSAUnregisterOwner(_button);
    [self removeButtonFromHost];
    _screenHost = nil;
    _hostedInScreen = NO;
    _placedButtonFrame = CGRectZero;
    [GSAAnchorView updateSharedHostVisibility];
  }
  // Mounted into a screen that isn't in a window, e.g. a tab that was never selected: UIKit doesn't call
  // -didMoveToWindow then, because the window didn't change. Check once things have settled.
  [self scheduleCheck];
}

- (void)updateEventEmitter:(const EventEmitter::Shared &)eventEmitter
{
  [super updateEventEmitter:eventEmitter];
  if (_button.window != nil) {
    GSARegisterOwner(_ownerId, [GSAProviderView surfaceIdForEventEmitter:eventEmitter], _button);
  }
  [self scheduleCheck];
}

- (void)mountingTransactionDidMount:(const MountingTransaction &)transaction
               withSurfaceTelemetry:(const SurfaceTelemetry &)surfaceTelemetry
{
  // Any transaction can hide, translate, clip, reparent, or change the screen's header without moving the anchor itself.
  if (self.window != nil) {
    [self updateObservedAncestors];
  }
  [self reportIfChanged];
  [self layoutButton];
  if (self.window != nil && GSAViewControllerForView(self).navigationController != nil) {
    // `RNSScreenStack` applies `navigationBarHidden` on the next main-queue turn after mounting.
    [self scheduleCheck];
  }
  if (_buttonShown && !_buttonInteractive && !_reportedCanReleaseDisabled) {
    [self scheduleDisableReleaseCheckWithDelay:0];
  }
}

/// An ancestor moved, scrolled, hid or faded. Checked once, just before Core Animation commits, however many of them
/// changed and however often.
- (void)ancestorChanged:(BOOL)scrolled
{
  if (!scrolled) {
    _lastAncestorAnimationTime = CACurrentMediaTime();
  }
  GSAUpdateBeforeCommit(self);
}

- (void)updateBeforeCommit
{
  CFTimeInterval pendingFade = 0;
  BOOL showing = GSAIsShowing(self, &pendingFade);
  if (pendingFade > 0) {
    [self scheduleFadeRecheck:pendingFade];
  }
  if (showing != _reportedInWindow) {
    [self scheduleCheck];
    if (_button != nil) {
      [GSAAnchorView updateSharedHostVisibility];
    }
  } else if (_buttonShown && !_buttonInteractive && !_reportedCanReleaseDisabled) {
    [self scheduleDisableReleaseCheckWithDelay:0];
  }
}

- (void)updateObservedAncestors
{
  UIWindow *window = self.window;
  if (window == nil) {
    [self stopObserving];
    return;
  }
  if (_ancestors == nil) {
    __weak __typeof(self) weakSelf = self;
    _ancestors = [[GSAAncestorObserver alloc] initWithAppearance:YES
                                                        onChange:^(BOOL scrolled) {
                                                          [weakSelf ancestorChanged:scrolled];
                                                        }];
  }
  [_ancestors observeFrom:self.superview until:window];
}

- (void)stopObserving
{
  [_ancestors stop];
}

- (void)scheduleCheck
{
  if (_checkScheduled) {
    return;
  }
  _checkScheduled = YES;
  __weak __typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    __typeof(self) strongSelf = weakSelf;
    if (strongSelf != nil) {
      strongSelf->_checkScheduled = NO;
      [strongSelf reportIfChanged];
      [strongSelf layoutButton];
    }
  });
}

- (void)scheduleFadeRecheck:(CFTimeInterval)duration
{
  if (_pendingFadeCheckScheduled) {
    return;
  }
  _pendingFadeCheckScheduled = YES;
  __weak __typeof(self) weakSelf = self;
  dispatch_after(
      dispatch_time(DISPATCH_TIME_NOW, (int64_t)((duration + 0.05) * NSEC_PER_SEC)),
      dispatch_get_main_queue(),
      ^{
        __typeof(self) strongSelf = weakSelf;
        if (strongSelf != nil) {
          strongSelf->_pendingFadeCheckScheduled = NO;
          [strongSelf reportIfChanged];
          [GSAAnchorView updateSharedHostVisibility];
        }
      });
}

- (void)scheduleDisableReleaseCheckWithDelay:(CFTimeInterval)delay
{
  if (_disableCheckScheduled || !_buttonShown || _buttonInteractive || _reportedCanReleaseDisabled) {
    return;
  }
  _disableCheckScheduled = YES;
  __weak __typeof(self) weakSelf = self;
  void (^run)(void) = ^{
    __typeof(self) strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    strongSelf->_disableCheckScheduled = NO;
    if (!strongSelf->_buttonShown || strongSelf->_buttonInteractive || strongSelf->_reportedCanReleaseDisabled) {
      return;
    }
    const CFTimeInterval sinceAnim = CACurrentMediaTime() - strongSelf->_lastAncestorAnimationTime;
    if (strongSelf->_lastAncestorAnimationTime > 0 && sinceAnim < 0.1) {
      [strongSelf scheduleDisableReleaseCheckWithDelay:(0.12 - sinceAnim)];
      return;
    }
    strongSelf->_disableCheckSettled = YES;
    [strongSelf reportIfChanged];
  };
  if (delay > 0) {
    dispatch_after(
        dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)),
        dispatch_get_main_queue(),
        run);
  } else {
    // Wait two main-queue turns: `RNSScreenStack` starts push/present/dismiss on the first main-queue turn after
    // `mountingTransactionDidMount:`, so by the second turn `transitionCoordinator` and `presentedViewController` are
    // already live if a route blur triggered this disable.
    dispatch_async(dispatch_get_main_queue(), ^{
      dispatch_async(dispatch_get_main_queue(), run);
    });
  }
}

/// Whether this screen's own navigation bar already shows a visible UIKit bar item at the back button slot.
/// Ignores bars from other navigation controllers or presentations, and freezes while this screen is leaving or covered
/// by another screen in the same navigation stack.
- (BOOL)computeSlotOccupied
{
  if (CGRectIsEmpty(_buttonFrame)) {
    return NO;
  }
  UIWindow *window = self.window;
  if (window == nil) {
    return _reportedSlotOccupied;
  }
  UIViewController *vc = GSAViewControllerForView(self);
  UINavigationController *nav = vc.navigationController;
  if (nav == nil) {
    return NO;
  }
  UIViewController *top = nav.topViewController;
  if (top == nil || !GSAIsDescendantViewController(vc, top)) {
    return _reportedSlotOccupied;
  }
  if (nav.isNavigationBarHidden) {
    return NO;
  }
  id<UIViewControllerTransitionCoordinator> transition = GSATransitionCoordinator(self);
  if (transition != nil) {
    UIViewController *fromVC = [transition viewControllerForKey:UITransitionContextFromViewControllerKey];
    if (fromVC != nil && GSAIsDescendantViewController(vc, fromVC)) {
      return _reportedSlotOccupied;
    }
  }
  CGRect slotInWindow;
  if (![self getButtonFrameInWindow:&slotInWindow]) {
    return _reportedSlotOccupied;
  }
  return GSANavigationControllerOccupiesSlot(nav, slotInWindow);
}

/// Where `_buttonFrame`, which is in its scope's space, is in this anchor's window. `NO` while that scope can't be
/// placed: its provider isn't mounted, or is in another window.
- (BOOL)getButtonFrameInWindow:(CGRect *)frame
{
  UIWindow *window = self.window;
  if (window == nil) {
    return NO;
  }
  CGPoint offset;
  CGRect bounds;
  UIView *space = [GSAProviderView spaceForScopeId:_scopeId
                                         surfaceId:[GSAProviderView surfaceIdForEventEmitter:_eventEmitter]
                                            window:window
                                            offset:&offset
                                            bounds:&bounds];
  if (space == nil) {
    return NO;
  }
  *frame = [space convertRect:CGRectOffset(_buttonFrame, offset.x, offset.y) toView:window];
  return YES;
}

- (BOOL)computeCanReleaseDisabled
{
  if (!_buttonShown || _buttonInteractive || !_disableCheckSettled) {
    return NO;
  }
  if (self.window == nil || !GSAIsShowing(self, NULL)) {
    return NO;
  }
  if (GSATransitionCoordinator(self) != nil) {
    return NO;
  }
  if (GSAHasPresentedModalOver(self)) {
    return NO;
  }
  if ([self isCoveredBySiblingAnchorAmong:nil]) {
    return NO;
  }
  if (_lastAncestorAnimationTime > 0 && CACurrentMediaTime() - _lastAncestorAnimationTime < 0.1) {
    return NO;
  }
  return YES;
}

- (void)reportIfChanged
{
  id<UIViewControllerTransitionCoordinator> transition =
      self.window != nil ? GSATransitionCoordinator(self) : nil;
  if (transition != nil) {
    [self placeAfterTransition:transition];
  }
  CFTimeInterval pendingFade = 0;
  BOOL inWindow = GSAIsShowing(self, &pendingFade);
  if (pendingFade > 0) {
    [self scheduleFadeRecheck:pendingFade];
  }
  BOOL slotOccupied = [self computeSlotOccupied];
  BOOL canReleaseDisabled = [self computeCanReleaseDisabled];
  if (inWindow == _reportedInWindow && slotOccupied == _reportedSlotOccupied &&
      canReleaseDisabled == _reportedCanReleaseDisabled) {
    return;
  }
  if (_eventEmitter == nullptr) {
    return;
  }
  _reportedInWindow = inWindow;
  _reportedSlotOccupied = slotOccupied;
  _reportedCanReleaseDisabled = canReleaseDisabled;
  std::static_pointer_cast<const GranularSafeAreaAnchorEventEmitter>(_eventEmitter)
      ->onWindowChange({
          .inWindow = (bool)inWindow,
          .slotOccupied = (bool)slotOccupied,
          .canReleaseDisabled = (bool)canReleaseDisabled,
      });
}

#pragma mark - Shared host visibility

- (BOOL)isButtonActivelyShown
{
  return _button != nil && _button.superview != nil && _button.window != nil && _buttonShown &&
      !_reportedSlotOccupied && GSAIsShowing(self, NULL);
}

/// Whether another actively shown anchor's button sits in the same host (e.g. JS stack / JS modal) or overlaps this
/// anchor's button from above (e.g. a JS overlay at the root, a settled sheet covering the slot, or an ancestor-hosted
/// button). During a UIKit screen/modal transition between two screen-hosted buttons, both stay visible so each slides
/// smoothly with its own screen. `shown` is every anchor whose button is actively shown, when the caller already knows.
- (BOOL)isCoveredBySiblingAnchorAmong:(NSHashTable<GSAAnchorView *> *_Nullable)shown
{
  UIWindow *window = self.window;
  if (window == nil || _button == nil || _button.superview == nil) {
    return NO;
  }
  const BOOL myTransitioning = GSATransitionCoordinator(self) != nil;
  CGRect myFrameInWindow = CGRectNull;
  for (GSAAnchorView *other in shown ?: GSAAllAnchors()) {
    if (other == self || other.window != window || (shown == nil && ![other isButtonActivelyShown])) {
      continue;
    }
    if (other->_button.superview == _button.superview) {
      if (GSAIsDrawnAbove(other, self) || (!GSAIsDrawnAbove(self, other) && other->_anchorOrder > _anchorOrder)) {
        return YES;
      }
      continue;
    }
    if (!GSAIsDrawnAbove(other->_button, _button)) {
      continue;
    }
    if (other->_hostedInScreen && (myTransitioning || GSATransitionCoordinator(other) != nil)) {
      continue;
    }
    if (CGRectIsNull(myFrameInWindow)) {
      myFrameInWindow = [_button convertRect:_button.bounds toView:window];
    }
    const CGRect otherFrameInWindow = [other->_button convertRect:other->_button.bounds toView:window];
    if (CGRectIntersectsRect(myFrameInWindow, otherFrameInWindow)) {
      return YES;
    }
  }
  return NO;
}

/// Hides overlapping native glass buttons that share the same host (or sit directly beneath an ancestor-hosted button)
/// without toggling `shown` in JS, so translucent Liquid Glass buttons never stack while fallback buttons stay hidden.
+ (void)updateSharedHostVisibility
{
  static GSAAnchorVisibilityUpdate *update = [GSAAnchorVisibilityUpdate new];
  GSAUpdateBeforeCommit(update);
}

+ (void)resolveSharedHostVisibility
{
  NSArray<GSAAnchorView *> *anchors = [GSAAllAnchors() allObjects];
  // Worked out once for each anchor, rather than once for each pair: every anchor checks every other one.
  NSHashTable<GSAAnchorView *> *shown =
      [NSHashTable hashTableWithOptions:NSPointerFunctionsStrongMemory | NSPointerFunctionsObjectPointerPersonality];
  for (GSAAnchorView *anchor in anchors) {
    if ([anchor isButtonActivelyShown]) {
      [shown addObject:anchor];
    }
  }
  for (GSAAnchorView *anchor in anchors) {
    UIButton *button = anchor->_button;
    if (button == nil || button.superview == nil) {
      continue;
    }
    if (button.window == nil) {
      // Detached screen: keep unhidden so the button is already visible on Frame 0 when the screen returns.
      button.hidden = NO;
      continue;
    }
    if (![shown containsObject:anchor]) {
      button.hidden = YES;
      continue;
    }
    button.hidden = [anchor isCoveredBySiblingAnchorAmong:shown];
  }
}

#pragma mark - The back button

/// Whether `rectInWindow` lies inside `candidate`'s bounds and every clipping ancestor up to `window`. Placing the
/// back button in a superview that doesn't contain its slot causes `clipsToBounds` to hide it and UIKit hit-testing to
/// ignore taps on it.
static BOOL GSAHostContainsRect(UIView *candidate, UIWindow *window, CGRect rectInWindow)
{
  const CGRect candidateInWindow = [candidate convertRect:candidate.bounds toView:window];
  if (!CGRectContainsRect(CGRectInset(candidateInWindow, -1, -1), rectInWindow)) {
    return NO;
  }
  for (UIView *view = candidate.superview; view != nil && view != window; view = view.superview) {
    if (view.clipsToBounds || view.layer.masksToBounds) {
      const CGRect clip = [view convertRect:view.bounds toView:window];
      if (!CGRectContainsRect(CGRectInset(clip, -1, -1), rectInWindow)) {
        return NO;
      }
    }
  }
  return YES;
}

/// Where `screen`, in `controller`'s presented modal, rests in `container` while the modal's own presentation (or
/// dismissal) runs in it: from the frame its presentation controller gives the presented view, which can be anywhere
/// (a full screen, a sheet at the bottom or floating above it, a form sheet in the middle of an iPad, a popover).
/// `CGRectNull` for any other transition.
static CGRect GSARestingFrameInPresentation(UIViewController *controller, UIView *screen, UIView *container)
{
  UIPresentationController *presentation = controller.presentationController;
  UIView *presented = presentation.presentedView;
  if (presentation == nil || presentation.containerView != container || presented == nil ||
      ![screen isDescendantOfView:presented]) {
    return CGRectNull;
  }
  const CGRect resting = presentation.frameOfPresentedViewInContainerView;
  if (CGRectIsEmpty(resting)) {
    return CGRectNull;
  }
  // The screen moves along with the presented view, wherever it is in it.
  const CGRect inPresented = [screen convertRect:screen.bounds toView:presented];
  return CGRectMake(
      CGRectGetMinX(resting) + CGRectGetMinX(inPresented) - presented.bounds.origin.x,
      CGRectGetMinY(resting) + CGRectGetMinY(inPresented) - presented.bounds.origin.y,
      CGRectGetWidth(screen.bounds),
      CGRectGetHeight(screen.bounds));
}

/// The direct child of `ancestor` that contains `descendant`, or `nil`.
static UIView *_Nullable GSADirectChildContaining(UIView *ancestor, UIView *descendant)
{
  for (UIView *current = descendant; current != nil && current != ancestor; current = current.superview) {
    if (current.superview == ancestor) {
      return current;
    }
  }
  return nil;
}

/// Puts the button in the screen's root view at its slot, or takes it out. Its frame is in its scope's coordinates
/// (the window's without one); in the screen, it's where the screen is at rest. If the screen (or its transition
/// container) is inset away from the column (for example when a root wrapper pads the navigator), it falls back to
/// the lowest ancestor containing the slot so the button stays visible, tappable, and still beneath presented modals.
- (void)layoutButton
{
  UIWindow *window = self.window;
  UIView *screen = window != nil ? (GSAScreenView(self) ?: window) : nil;
  BOOL slotOccupied = [self computeSlotOccupied];
  if (slotOccupied != _reportedSlotOccupied) {
    [self reportIfChanged];
  }

  if (!_buttonShown || slotOccupied || CGRectIsEmpty(_buttonFrame)) {
    GSAUnregisterOwner(_button);
    [self removeButtonFromHost];
    _screenHost = nil;
    _hostedInScreen = NO;
    _placedButtonFrame = CGRectZero;
    [GSAAnchorView updateSharedHostVisibility];
    return;
  }

  if (screen == nil) {
    // Screen left the window (pushed behind another screen, under a full-screen modal, unselected tab). If our button
    // lives inside that detached screen and this anchor is still mounted in it, keep the button attached so it is
    // already in place on Frame 0 when the screen slides back in, without re-playing an appear animation.
    GSAUnregisterOwner(_button);
    if (self.superview == nil || !_hostedInScreen || _button.superview != _screenHost ||
        ![self isDescendantOfView:_screenHost]) {
      [self removeButtonFromHost];
      _screenHost = nil;
      _hostedInScreen = NO;
      _placedButtonFrame = CGRectZero;
    }
    [GSAAnchorView updateSharedHostVisibility];
    return;
  }

  CGRect inWindow;
  if (![self getButtonFrameInWindow:&inWindow]) {
    // The scope the frame is in can't be placed right now, so neither can the button: it stays where it is.
    return;
  }

  if (_button == nil) {
    __weak __typeof(self) weakSelf = self;
    _button = GSAMakeGlassButton(^{
      [weakSelf emitPress];
    });
    GSAConfigureGlassButton(_button, _systemImage, _label);
  }
  _button.userInteractionEnabled = _buttonInteractive;
  _button.isAccessibilityElement = _buttonInteractive;
  _button.accessibilityElementsHidden = !_buttonInteractive;

  id<UIViewControllerTransitionCoordinator> transition = GSATransitionCoordinator(self);
  UIViewController *vc = GSAViewControllerForView(self);
  const BOOL isSizeTransition = transition != nil && GSAIsSizeTransition(transition);

  UIView *host = screen;
  CGRect modalRestingInContainer = CGRectNull;
  if (transition != nil && !isSizeTransition && transition.containerView != nil) {
    UIView *container = transition.containerView;
    if (vc != nil && vc.presentingViewController != nil && !CGRectIsEmpty(screen.bounds)) {
      modalRestingInContainer = GSARestingFrameInPresentation(vc, screen, container);
      if (CGRectIsNull(modalRestingInContainer)) {
        // Another transition in the modal, or its presentation controller doesn't say: a sheet resting at the bottom,
        // centred.
        const CGFloat originX = (CGRectGetWidth(container.bounds) - CGRectGetWidth(screen.bounds)) / 2;
        const CGFloat originY = CGRectGetHeight(container.bounds) - CGRectGetHeight(screen.bounds);
        modalRestingInContainer =
            CGRectMake(originX, originY, CGRectGetWidth(screen.bounds), CGRectGetHeight(screen.bounds));
      }
      const CGRect restingInWindow = [container convertRect:modalRestingInContainer toView:window];
      const BOOL fits = CGRectContainsRect(CGRectInset(restingInWindow, -1, -1), inWindow) &&
          GSAHostContainsRect(container, window, inWindow);
      if (!fits) {
        host = window;
        for (UIView *ancestor = container; ancestor != nil && ancestor != window; ancestor = ancestor.superview) {
          if (GSAHostContainsRect(ancestor, window, inWindow)) {
            host = ancestor;
            break;
          }
        }
      }
    } else if (!GSAHostContainsRect(container, window, inWindow)) {
      host = window;
      for (UIView *ancestor = container.superview; ancestor != nil && ancestor != window;
           ancestor = ancestor.superview) {
        if (GSAHostContainsRect(ancestor, window, inWindow)) {
          host = ancestor;
          break;
        }
      }
    }
  } else if (!GSAHostContainsRect(screen, window, inWindow)) {
    host = window;
    for (UIView *ancestor = screen.superview; ancestor != nil && ancestor != window; ancestor = ancestor.superview) {
      if (GSAHostContainsRect(ancestor, window, inWindow)) {
        host = ancestor;
        break;
      }
    }
  }

  const BOOL appearing = _button.superview != host;
  CGRect frame;
  if (host == screen && transition != nil && !isSizeTransition) {
    if (!appearing && !CGRectIsEmpty(_button.frame) && CGRectEqualToRect(_placedButtonFrame, _buttonFrame)) {
      // Already placed at rest in `screen`: keep its resting frame while the screen or sheet animates out/in.
      frame = _button.frame;
    } else {
      UIView *container = transition.containerView;
      const CGRect inContainer = container != nil ? [container convertRect:inWindow fromView:nil] : inWindow;
      frame = !CGRectIsNull(modalRestingInContainer)
          ? CGRectOffset(inContainer, -modalRestingInContainer.origin.x, -modalRestingInContainer.origin.y)
          : inContainer;
    }
    [self placeAfterTransition:transition];
  } else {
    frame = [host convertRect:inWindow fromView:nil];
    if (transition != nil) {
      [self placeAfterTransition:transition];
    }
  }

  if (host == screen) {
    if (appearing) {
      [self removeButtonFromHost];
      [host addSubview:_button];
    } else if (host.subviews.lastObject != _button) {
      // React Native added views to the screen since; the button stays on top of them.
      [host bringSubviewToFront:_button];
    }
  } else {
    UIView *branch = GSADirectChildContaining(host, screen);
    if (branch != nil) {
      if (appearing) {
        [self removeButtonFromHost];
        [host insertSubview:_button aboveSubview:branch];
      } else {
        NSUInteger branchIndex = [host.subviews indexOfObjectIdenticalTo:branch];
        NSUInteger buttonIndex = [host.subviews indexOfObjectIdenticalTo:_button];
        if (branchIndex != NSNotFound && buttonIndex != NSNotFound && buttonIndex < branchIndex) {
          [host insertSubview:_button aboveSubview:branch];
        }
      }
    } else if (appearing) {
      [self removeButtonFromHost];
      [host addSubview:_button];
    }
  }
  _screenHost = (host == screen && screen != window) ? screen : nil;
  _hostedInScreen = (_screenHost != nil);
  _button.frame = frame;
  _placedButtonFrame = _buttonFrame;
  GSARegisterOwner(_ownerId, [GSAProviderView surfaceIdForEventEmitter:_eventEmitter], _button);
  // The animation decision below needs the answer now, before the shared pass for existing buttons.
  if (appearing) {
    _button.hidden = ![self isButtonActivelyShown] || [self isCoveredBySiblingAnchorAmong:nil];
  }
  [GSAAnchorView updateSharedHostVisibility];
  if (appearing && !_button.hidden && ![self replacesRemovedButton]) {
    GSAAnimateGlassButtonIn(_button);
  }
}

- (void)removeButtonFromHost
{
  if (_button.window != nil && !_button.hidden) {
    GSARemovedButtonWindow = _button.window;
    GSARemovedButtonFrame = [_button convertRect:_button.bounds toView:nil];
    GSARemovedButtonTime = CACurrentMediaTime();
  }
  [_button removeFromSuperview];
}

/// Whether the button shows up where a shown one was taken away a moment ago.
- (BOOL)replacesRemovedButton
{
  UIWindow *window = _button.window;
  if (window == nil || window != GSARemovedButtonWindow || CACurrentMediaTime() - GSARemovedButtonTime > 0.1) {
    return NO;
  }
  const CGRect frame = [_button convertRect:_button.bounds toView:nil];
  const BOOL matches = fabs(CGRectGetMidX(frame) - CGRectGetMidX(GSARemovedButtonFrame)) < 1 &&
      fabs(CGRectGetMidY(frame) - CGRectGetMidY(GSARemovedButtonFrame)) < 1;
  if (matches) {
    GSARemovedButtonWindow = nil;
  }
  return matches;
}

- (void)placeAfterTransition:(id<UIViewControllerTransitionCoordinator>)transition
{
  if (transition == _awaitedTransition) {
    return;
  }
  _awaitedTransition = transition;
  [GSAAnchorView updateSharedHostVisibility];
  __weak __typeof(self) weakSelf = self;
  BOOL waiting = [transition animateAlongsideTransition:nil
                                             completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                                               __typeof(self) strongSelf = weakSelf;
                                               if (strongSelf != nil) {
                                                 strongSelf->_awaitedTransition = nil;
                                                 if (strongSelf->_buttonShown && !strongSelf->_buttonInteractive &&
                                                     !strongSelf->_reportedCanReleaseDisabled) {
                                                   strongSelf->_disableCheckSettled = NO;
                                                   // Give React Navigation's `onDismissed` / `focus` event a moment to
                                                   // re-enable a returning screen before releasing a held disable.
                                                   [strongSelf scheduleDisableReleaseCheckWithDelay:0.08];
                                                 }
                                                 [strongSelf reportIfChanged];
                                                 [strongSelf layoutButton];
                                               }
                                             }];
  if (!waiting) {
    _awaitedTransition = nil;
    dispatch_async(dispatch_get_main_queue(), ^{
      __typeof(self) strongSelf = weakSelf;
      if (strongSelf != nil) {
        if (strongSelf->_buttonShown && !strongSelf->_buttonInteractive && !strongSelf->_reportedCanReleaseDisabled) {
          strongSelf->_disableCheckSettled = NO;
          [strongSelf scheduleDisableReleaseCheckWithDelay:0.08];
        }
        [strongSelf reportIfChanged];
        [strongSelf layoutButton];
      }
    });
  }
}

- (void)emitPress
{
  if (_buttonShown && _buttonInteractive && _eventEmitter != nullptr) {
    std::static_pointer_cast<const GranularSafeAreaAnchorEventEmitter>(_eventEmitter)
        ->onButtonPress(GranularSafeAreaAnchorEventEmitter::OnButtonPress{});
  }
}

@end
