import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { createBackButtonId } from './backButtonId';
import { useGranularSafeAreaStore } from './hooks';
import { AnchorView, nativeHostsBackButton } from './nativeBridge';
import { backButtonSystemImage, type BackButtonIcon } from './store';

export type SystemBackButtonIcon = BackButtonIcon;

export type SystemBackButtonProps = {
  /** Called when the system back button is pressed. */
  onPress: () => unknown;
  /** Turn the system back button off, e.g. while the screen can't go back. Defaults to `true`. */
  enabled?: boolean;
  /** `back` (default) shows a chevron, `close` a cross, for modals. */
  icon?: SystemBackButtonIcon;
  /** Read by VoiceOver. Defaults to "Back", or "Close" with the `close` icon. */
  accessibilityLabel?: string;
  /**
   * Your own back button. It's shown where the system has no place for one, and hidden while the system shows it.
   *
   * A function is called with `shown` (whether the system shows its button) and always rendered, so you decide what to
   * show either way, such as a header that drops its own back button and moves its title over. `keepSpace` doesn't
   * apply to it.
   */
  children?: ReactNode | ((shown: boolean) => ReactNode);
  /**
   * Keep your button's space while the system shows its own: it stays laid out, invisible, untouchable and hidden from
   * screen readers, instead of being unmounted, so a header that lays it out in a row keeps its title where it was.
   * Your button is then wrapped in a plain `View`, whether it shows or not. Defaults to `false`.
   */
  keepSpace?: boolean;
};

type BackButtonOptions = Pick<
  SystemBackButtonProps,
  'onPress' | 'enabled' | 'icon' | 'accessibilityLabel'
>;

type BackButtonResult = {
  shown: boolean;
  button: ReactElement;
};

/**
 * Registers a back button with the store and anchors the native glass button inside the screen.
 * Internal helper powering {@link SystemBackButton}.
 */
function useSystemBackButton({
  onPress,
  enabled = true,
  icon = 'back',
  accessibilityLabel = icon === 'close' ? 'Close' : 'Back',
}: BackButtonOptions): BackButtonResult {
  const store = useGranularSafeAreaStore();
  // Unique across stores rather than taken from this one, as the button keeps it when its store changes.
  const [id] = useState(createBackButtonId);
  const onPressRef = useRef(onPress);
  useLayoutEffect(() => {
    onPressRef.current = onPress;
  });

  const [slotOccupied, setSlotOccupied] = useState(false);
  const [heldDisabled, setHeldDisabled] = useState(false);
  const [wasActive, setWasActive] = useState(false);

  // Registered in a layout effect, so the first frame already shows the system's button instead of the app's own.
  const initial = useRef({ enabled, icon, accessibilityLabel });
  useLayoutEffect(() => {
    store.registerBackButton(id, {
      ...initial.current,
      onPress: () => onPressRef.current(),
      inWindow: true,
      ...(nativeHostsBackButton ? { slotOccupied: false } : {}),
    });
    return () => store.unregisterBackButton(id);
  }, [store, id]);
  useLayoutEffect(() => {
    store.updateBackButton(id, { enabled, icon, accessibilityLabel });
  }, [store, id, enabled, icon, accessibilityLabel]);

  // Each getter is the server snapshot too: without one, React throws while rendering on the server or for a static
  // export.
  const slot = useSyncExternalStore(
    store.subscribe,
    store.getBackButtonSlot,
    store.getBackButtonSlot
  );
  const getPrimaryButton = () => {
    const button = store.getSnapshot().backButton;
    return button?.owner === id ? button : null;
  };
  const primaryButton = useSyncExternalStore(
    store.subscribe,
    getPrimaryButton,
    getPrimaryButton
  );

  // On native hosts (iOS), each screen's anchor draws its own glass button inside its own screen view and checks only
  // whether *this* screen's navigation bar occupies the slot. That keeps a blurred, transitioning, or modal-covered
  // screen's button below the status cluster until the user no longer sees it, instead of jumping back to its normal
  // location when another route or modal mounts or brings its own header.
  const canShowNative = nativeHostsBackButton && slot !== null && !slotOccupied;
  const wantNativeShown = enabled && canShowNative;

  // If `enabled` turns off while the system button is already showing (for example, `enabled={isFocused}` on route
  // blur or modal open/close), hold `shown` true until the native anchor confirms the screen is stationary and
  // unobstructed so the fallback button doesn't jump into view mid-transition or behind a sheet.
  let effectiveHeld = heldDisabled;
  if (wantNativeShown) {
    if (effectiveHeld) {
      effectiveHeld = false;
      setHeldDisabled(false);
    }
    if (!wasActive) {
      setWasActive(true);
    }
  } else if (!canShowNative) {
    if (effectiveHeld) {
      effectiveHeld = false;
      setHeldDisabled(false);
    }
    if (wasActive) {
      setWasActive(false);
    }
  } else if (!enabled && wasActive) {
    if (!effectiveHeld) {
      effectiveHeld = true;
      setHeldDisabled(true);
    }
    setWasActive(false);
  }

  const shown = nativeHostsBackButton
    ? wantNativeShown || (effectiveHeld && canShowNative)
    : primaryButton !== null;

  const buttonFrame = nativeHostsBackButton
    ? slot
    : (primaryButton?.frame ?? null);
  const buttonIcon = nativeHostsBackButton
    ? icon
    : (primaryButton?.icon ?? icon);
  const buttonLabel = nativeHostsBackButton
    ? accessibilityLabel
    : (primaryButton?.accessibilityLabel ?? accessibilityLabel);
  const buttonOwnerId = primaryButton !== null ? store.backButtonOwnerId : 0;

  const button = useMemo(
    () => (
      <AnchorView
        style={styles.anchor}
        // The button's frame is in the store's space, so the anchor places it from there.
        scopeId={store.scopeId}
        onWindowChange={(event) => {
          const {
            inWindow,
            slotOccupied: occupied = false,
            canReleaseDisabled = false,
          } = event.nativeEvent;
          if (nativeHostsBackButton) {
            setSlotOccupied(occupied);
            if (canReleaseDisabled) {
              setHeldDisabled(false);
            }
          }
          store.updateBackButton(id, {
            inWindow,
            ...(nativeHostsBackButton ? { slotOccupied: occupied } : {}),
          });
        }}
        button={
          buttonFrame
            ? {
                shown,
                interactive: enabled,
                ...buttonFrame,
                systemImage: backButtonSystemImage(buttonIcon),
                label: buttonLabel,
                ownerId: buttonOwnerId,
              }
            : undefined
        }
        onButtonPress={() => store.pressBackButton(id)}
      />
    ),
    [
      store,
      id,
      shown,
      enabled,
      buttonFrame,
      buttonIcon,
      buttonLabel,
      buttonOwnerId,
    ]
  );

  return { shown, button };
}

/**
 * Wrap your custom back button in this to make it native where the system has a place for one: on the iPhone Duo it
 * moves into the vertical bar, right below the status cluster, as a system glass button. Everywhere else your button
 * stays as it is.
 *
 * ```tsx
 * <SystemBackButton onPress={navigation.goBack}>
 *   <MyBackButton onPress={navigation.goBack} />
 * </SystemBackButton>
 * ```
 */
export function SystemBackButton({
  children,
  keepSpace = false,
  ...options
}: SystemBackButtonProps) {
  const { shown, button } = useSystemBackButton(options);
  if (typeof children === 'function') {
    return (
      <>
        {button}
        {children(shown)}
      </>
    );
  }
  if (keepSpace) {
    return (
      <>
        {button}
        <View
          style={shown ? styles.keptSpace : undefined}
          pointerEvents={shown ? 'none' : 'auto'}
          accessibilityElementsHidden={shown}
          importantForAccessibility={shown ? 'no-hide-descendants' : 'auto'}
        >
          {children}
        </View>
      </>
    );
  }
  return (
    <>
      {button}
      {shown ? null : children}
    </>
  );
}

const styles = StyleSheet.create({
  keptSpace: { opacity: 0 },
  // 1 pt rather than 0: a zero-size view can be culled, which would take it out of the window.
  anchor: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    pointerEvents: 'none',
  },
});
