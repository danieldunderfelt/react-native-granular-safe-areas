#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

// Helpers the native views share: which views draw app UI and in what order, screens and their transitions, and
// following ancestors as they move.

/// The views that draw app UI other views may have to avoid: UIKit bars, the vertical bar back button, accessories.
/// A region names its view by id, because regions travel through JS as plain numbers. UIKit bars get positive ids here;
/// views created from JS bring their own negative ids. 0 means no owner: system UI, which covers everything.
FOUNDATION_EXTERN NSInteger GSAOwnerIdForView(UIView *view);
FOUNDATION_EXTERN void GSARegisterOwner(NSInteger ownerId, UIView *view);
FOUNDATION_EXTERN void GSAUnregisterOwner(NSInteger ownerId, UIView *view);
FOUNDATION_EXTERN UIView *_Nullable GSAOwnerView(NSInteger ownerId);

/// Whether `view` is drawn on top of `other`: where their branches of the view hierarchy meet, `view`'s comes later
/// (or has the higher `zPosition`, which is how React Native's `zIndex` is applied). A presented sheet or modal is drawn
/// on top of the screen it was presented from, and a view rendered later at the root (a JS overlay) on top of
/// everything rendered before it. A view is never drawn on top of its own ancestors or descendants.
FOUNDATION_EXTERN BOOL GSAIsDrawnAbove(UIView *view, UIView *other);

/// Whether one of the two views contains the other.
FOUNDATION_EXTERN BOOL GSAAreRelated(UIView *view, UIView *other);

/// The root view of the screen `view` is in: the view of the nearest view controller above it.
FOUNDATION_EXTERN UIView *_Nullable GSAScreenView(UIView *view);

/// The transition the screen `view` is in is part of, if one is running. A view controller transition moves screens
/// around, and React Native lays the incoming one out as it goes, so positions are only settled once it's done.
FOUNDATION_EXTERN id<UIViewControllerTransitionCoordinator> _Nullable GSATransitionCoordinator(UIView *view);

/// Whether `transition` is a window size, rotation or fold transition rather than a navigation push, pop or
/// presentation: size transitions have no view controllers coming or going.
FOUNDATION_EXTERN BOOL GSAIsSizeTransition(id<UIViewControllerTransitionCoordinator> transition);

/// Observes the views between a view and one of its ancestors with key-value observing, so the view can follow them as
/// they move: their layers' position, bounds and transform, and a scroll view's content offset instead of its layer's
/// bounds. With `appearance`, also their layers' hidden and opacity. It holds the views until it stops, so they can
/// always be unobserved; stop it when the view leaves the window, which it does whenever they do.
@interface GSAAncestorObserver : NSObject

/// `onChange` is called from inside the setter, with whether a scroll view scrolled rather than a layer changed.
- (instancetype)initWithAppearance:(BOOL)appearance onChange:(void (^)(BOOL scrolled))onChange NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;

/// Observes `views` instead of what it observed before. Nothing happens when they're the same views.
- (void)observe:(NSArray<UIView *> *)views;
- (void)stop;

@end

NS_ASSUME_NONNULL_END
