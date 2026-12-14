#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// The app's primary visible normal-level window, preferring the key window.
FOUNDATION_EXTERN UIWindow *_Nullable GSAAppWindow(void);

/// The window the default store follows: the one React Native's content is in. With several (more scenes, or React
/// Native in more than one window), the key one, then `current` if it's still one of them, then one in a scene in the
/// foreground. A window without React Native's content, such as a toast's or a banner's own window, is never picked.
/// Until React Native has mounted anything: `current` while it's shown, or the app's window (`GSAAppWindow`).
/// `showsReactNative` says which of the two it is.
FOUNDATION_EXTERN UIWindow *_Nullable GSAReactNativeWindow(
    UIWindow *_Nullable current,
    BOOL *_Nullable showsReactNative);

/// Stands in for a provider when the app has none: an empty view behind everything in the window React Native's
/// content is in (`GSAReactNativeWindow`), following the window's metrics (`GSAMetricsForView`) the way a provider
/// follows its own, and handing them to every listener as JSON. It ignores touches and accessibility, and fills the
/// window, so its metrics are the window's. It only follows the window while someone listens.
@interface GSAWindowObserver : NSObject

+ (instancetype)shared;

/// The window being followed, or the one a new subscriber would see when there are no listeners.
@property (nonatomic, readonly, nullable) UIWindow *observedWindow;

/// Starts following the window for `owner`, a React Native instance's module, now or as soon as there is one, in place
/// of any handler `owner` had. `onChange` gets every change, starting with the current metrics. Holds `owner` weakly.
- (void)addHandler:(void (^)(NSString *payload))onChange forOwner:(id)owner;
/// Stops telling `owner` about changes. Once no one is left, stops following the window altogether.
- (void)removeHandlerForOwner:(id)owner;
/// Re-reads everything, e.g. after navigation changed the bars. Nothing happens while no one listens.
- (void)refresh;

@end

NS_ASSUME_NONNULL_END
