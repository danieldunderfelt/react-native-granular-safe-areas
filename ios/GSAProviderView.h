#import <React/RCTViewComponentView.h>

NS_ASSUME_NONNULL_BEGIN

/// Native side of `SafeAreaScope`. Reports `GSAMetricsForView(self)` to JS whenever it changes, and registers under
/// the scope's `scopeId`, so the views JS hands the scope's regions measure in it.
@interface GSAProviderView : RCTViewComponentView

/// The provider registered under `scopeId`, while it's mounted. `nil` for 0.
+ (nullable GSAProviderView *)providerForScopeId:(NSInteger)scopeId;

/// The space a view in `window` measures in when JS hands it the regions of `scopeId`, which are in it. JS picks the
/// regions from React context, and only it knows which scope that is: a portal or a modal takes content out of its
/// scope's view, and a scope around part of the app isn't where views outside it are.
///
/// - 0 (no scope): the window, which the default store's metrics are reported in.
/// - Otherwise the scope's provider, while it's in `window`. A full-screen modal takes the screens beneath it out of
///   the window, provider and all; content presented from inside the scope is then measured in the window, from where
///   the provider last was in it.
///
/// Returns the view to measure in, `offset`, which turns its coordinates into the scope's (subtract it), and `bounds`,
/// the scope's bounds in its own coordinates. `nil` while the regions can't be placed: the scope's provider isn't
/// mounted, or is in another window. A view measures nothing then, and keeps what it has.
+ (nullable UIView *)spaceForScopeId:(NSInteger)scopeId
                              window:(UIWindow *)window
                              offset:(CGPoint *)offset
                              bounds:(CGRect *)bounds;

/// Re-scans the bars and reports if anything changed.
- (void)refresh;

@end

NS_ASSUME_NONNULL_END
