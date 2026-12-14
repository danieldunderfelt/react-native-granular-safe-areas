#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// Follows the metrics of a host view (`GSAMetricsForView`) as the system UI around it changes, and calls `onChange`
/// with them as JSON whenever they do. Used by the provider view, and by the window observer that stands in for a
/// provider when there is none.
///
/// The host forwards its UIKit callbacks: `-didMoveToWindow`, `-layoutSubviews`, `-safeAreaInsetsDidChange`,
/// `-traitCollectionDidChange:` and `-updateConstraints`, which must also return YES from
/// `+requiresConstraintBasedLayout`: UIKit only tracks the reserved regions read in `-updateConstraints` for views taking
/// part in constraint-based layout.
@interface GSAMetricsMonitor : NSObject

- (instancetype)initWithView:(UIView *)view onChange:(void (^)(NSString *payload))onChange NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;

/// Suspends live metrics for an inactive or mocked scope. Resuming publishes a fresh snapshot.
@property (nonatomic, getter=isPaused) BOOL paused;

- (void)viewDidMoveToWindow;
- (void)viewDidLayoutSubviews;
- (void)viewSafeAreaInsetsDidChange;
/// Only used before iOS 17, which has no trait change registration.
- (void)viewTraitCollectionDidChange:(UITraitCollection *_Nullable)previousTraitCollection;
/// Reports if the host moved in its window without being laid out: an ancestor moved it, or it moved without resizing.
/// Cheap enough to call after every mounting transaction.
- (void)viewMayHaveMoved;
/// Reads the reserved regions, so UIKit runs `-updateConstraints` again when they change, and reports.
- (void)viewUpdateConstraints;

/// Re-scans the bars and reports if anything changed. Scans are at least 0.1 s apart: a request that comes sooner reports
/// straight away with the bars already found, and scans once the time is up.
- (void)refresh;
/// Forgets what was reported, so the next report goes out even if nothing changed (a new listener).
- (void)resetReported;
/// Stops observing, e.g. when the host is recycled.
- (void)stop;

@end

NS_ASSUME_NONNULL_END
