import {
  isValidElement,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import { View } from 'react-native';
import { createBackButtonId } from './backButtonId';
import type { GranularSafeAreaStore } from './store';
import type { SystemBackButtonProps } from './SystemBackButton';

function childLabel(children: SystemBackButtonProps['children']) {
  if (!isValidElement<{ accessibilityLabel?: unknown }>(children))
    return undefined;
  const label = children.props.accessibilityLabel;
  return typeof label === 'string' ? label : undefined;
}

/** The mock and runtime share the same ownership, label and latest-press rules. */
export function useBackButtonRegistration(
  store: GranularSafeAreaStore,
  {
    onPress,
    enabled = true,
    icon = 'back',
    accessibilityLabel: label,
    children,
  }: SystemBackButtonProps,
  nativeHostsBackButton: boolean
) {
  const localLabel = label ?? childLabel(children);
  const accessibilityLabel =
    localLabel ?? (icon === 'close' ? 'Close' : 'Back');
  const [id] = useState(createBackButtonId);
  const latest = useRef({ onPress, enabled, icon, accessibilityLabel });
  useLayoutEffect(() => {
    latest.current = { onPress, enabled, icon, accessibilityLabel };
  });
  useLayoutEffect(() => {
    store.registerBackButton(id, {
      ...latest.current,
      onPress: () => latest.current.onPress(),
      inWindow: true,
      ...(nativeHostsBackButton ? { slotOccupied: false } : {}),
    });
    return () => store.unregisterBackButton(id);
  }, [store, id, nativeHostsBackButton]);
  useLayoutEffect(() => {
    store.updateBackButton(id, { enabled, icon, accessibilityLabel });
  }, [store, id, enabled, icon, accessibilityLabel]);
  const getPrimaryButton = () => {
    const button = store.getSnapshot().backButton;
    return button?.owner === id ? button : null;
  };
  const primaryButton = useSyncExternalStore(
    store.subscribe,
    getPrimaryButton,
    getPrimaryButton
  );
  return { id, enabled, icon, localLabel, primaryButton };
}

const KEPT_SPACE = { opacity: 0 };

export function renderBackButton(
  { children, keepSpace }: SystemBackButtonProps,
  { shown, button }: { shown: boolean; button: ReactElement }
) {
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
          style={shown ? KEPT_SPACE : undefined}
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
