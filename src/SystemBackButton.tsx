import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { renderBackButton, useBackButtonRegistration } from './backButton';
import { useGranularSafeAreaStore } from './hooks';
import { AnchorView, nativeHostsBackButton } from './nativeBridge';
import { backButtonSystemImage, type BackButtonIcon } from './store';
import { useHeldShown } from './useHeldShown';

export type SystemBackButtonIcon = BackButtonIcon;

export type SystemBackButtonProps = {
  /** Called when the system back button is pressed. */
  onPress: () => unknown;
  /** Turn the system back button off, e.g. while the screen can't go back. Defaults to `true`. */
  enabled?: boolean;
  /** `back` (default) shows a chevron, `close` a cross, for modals. */
  icon?: SystemBackButtonIcon;
  /** Read by VoiceOver. Inherits a child button’s accessibility label, then defaults to Back or Close. */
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

function useSystemBackButton(props: SystemBackButtonProps) {
  const store = useGranularSafeAreaStore();
  const { id, enabled, icon, localLabel, primaryButton } =
    useBackButtonRegistration(store, props, nativeHostsBackButton);
  const [slotOccupied, setSlotOccupied] = useState(false);

  const slot = useSyncExternalStore(
    store.subscribe,
    store.getBackButtonSlot,
    store.getBackButtonSlot
  );
  // On native hosts (iOS), each screen's anchor draws its own glass button inside its own screen view and checks only
  // whether *this* screen's navigation bar occupies the slot. That keeps a blurred, transitioning, or modal-covered
  // screen's button below the status cluster until the user no longer sees it, instead of jumping back to its normal
  // location when another route or modal mounts or brings its own header.
  const canShowNative = nativeHostsBackButton && slot !== null && !slotOccupied;

  // If `enabled` turns off while the system button is already showing (for example, `enabled={isFocused}` on route
  // blur or modal open/close), it stays shown until the native anchor confirms the screen is stationary and
  // unobstructed, so the fallback button doesn't jump into view mid-transition or behind a sheet.
  const native = useHeldShown(enabled, canShowNative, false);
  const releaseHold = native.release;

  const shown = nativeHostsBackButton ? native.shown : primaryButton !== null;

  const buttonFrame = nativeHostsBackButton
    ? slot
    : (primaryButton?.frame ?? null);
  const buttonIcon = nativeHostsBackButton
    ? icon
    : (primaryButton?.icon ?? icon);
  const buttonLabel = nativeHostsBackButton
    ? localLabel
    : primaryButton?.accessibilityLabel;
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
              releaseHold();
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
      releaseHold,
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
export function SystemBackButton(props: SystemBackButtonProps) {
  return renderBackButton(props, useSystemBackButton(props));
}

const styles = StyleSheet.create({
  // 1 pt rather than 0: a zero-size view can be culled, which would take it out of the window.
  anchor: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    pointerEvents: 'none',
  },
});
