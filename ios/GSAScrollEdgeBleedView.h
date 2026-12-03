#import <React/RCTViewComponentView.h>

NS_ASSUME_NONNULL_BEGIN

/// Wraps a screen's scroll view so that when a column pads its content away from the iPhone Duo's vertical bar, the
/// underlying `UIScrollView` widens under the bar while its content view shifts back into the safe area. UIKit's
/// scroll-edge effect and scroll indicator then reach the screen edge under the vertical bar, matching system apps.
@interface GSAScrollEdgeBleedView : RCTViewComponentView
@end

NS_ASSUME_NONNULL_END
