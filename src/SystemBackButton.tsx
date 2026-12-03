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
import { useGranularSafeAreaStore } from './hooks';
import { AnchorView } from './nativeBridge';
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
  const [id] = useState(() => store.createBackButtonId());
  const onPressRef = useRef(onPress);
  useLayoutEffect(() => {
    onPressRef.current = onPress;
  });

  // Registered in a layout effect, so the first frame already shows the system's button instead of the app's own.
  const initial = useRef({ enabled, icon, accessibilityLabel });
  useLayoutEffect(() => {
    store.registerBackButton(id, {
      ...initial.current,
      onPress: () => onPressRef.current(),
      inWindow: true,
    });
    return () => store.unregisterBackButton(id);
  }, [store, id]);
  useLayoutEffect(() => {
    store.updateBackButton(id, { enabled, icon, accessibilityLabel });
  }, [store, id, enabled, icon, accessibilityLabel]);

  const state = useSyncExternalStore(store.subscribe, () => {
    const button = store.getSnapshot().backButton;
    return button?.owner === id ? button : null;
  });

  const button = useMemo(
    () => (
      <AnchorView
        style={styles.anchor}
        onWindowChange={(event) =>
          store.updateBackButton(id, { inWindow: event.nativeEvent.inWindow })
        }
        button={
          state
            ? {
                shown: true,
                ...state.frame,
                systemImage: backButtonSystemImage(state.icon),
                label: state.accessibilityLabel,
                ownerId: store.backButtonOwnerId,
              }
            : undefined
        }
        onButtonPress={store.pressBackButton}
      />
    ),
    [store, id, state]
  );

  return { shown: state !== null, button };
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
