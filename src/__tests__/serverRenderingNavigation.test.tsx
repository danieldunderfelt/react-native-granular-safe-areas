// Server rendering (and static export, such as Expo Router's for web) renders each component once with
// react-dom/server, where `useSyncExternalStore` needs a server snapshot or throws.
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    (props: Record<string, unknown>): unknown =>
      createElement(name, props);
  return {
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      hairlineWidth: 1,
    },
    Platform: { OS: 'ios' },
    Dimensions: {
      get: () => ({ width: 0, height: 0 }),
      addEventListener: () => ({ remove() {} }),
    },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  initialWindowMetrics: null,
}));
jest.mock('../nativeBridge', () => {
  const { createElement } = jest.requireActual('react');
  return {
    AnchorView: (props: Record<string, unknown>) =>
      createElement('native-anchor', { 'data-shown': String(props.button) }),
    nativeHostsBackButton: true,
  };
});

import type { ReactElement } from 'react';
import { GranularSafeAreaContext } from '../context';
import { fixtures } from '../fixtures';
import { buildRegions } from '../geometry';
import { GranularSafeAreaStore } from '../store';
import { SystemBackButton } from '../SystemBackButton';
import { useSystemHeaderItems } from '../systemHeader';

// react-dom has no types installed: it's only here through the example's web build.
const { renderToString } = jest.requireActual<{
  renderToString(element: ReactElement): string;
}>('react-dom/server');

function storeFor() {
  const metrics = fixtures.iPhoneDuoOuterPortrait;
  const store = new GranularSafeAreaStore(
    () => null,
    () => {}
  );
  store.publish(
    buildRegions(metrics),
    metrics,
    buildRegions(metrics, { granular: false })
  );
  return store;
}

function Header() {
  const { shown } = useSystemHeaderItems(
    { setOptions() {} },
    { maxVerticalItems: 'auto' }
  );
  return <span>{shown ? 'system header' : 'own header'}</span>;
}

describe('server rendering', () => {
  it('renders useSystemHeaderItems', () => {
    expect(
      renderToString(
        <GranularSafeAreaContext.Provider value={storeFor()}>
          <Header />
        </GranularSafeAreaContext.Provider>
      )
    ).toContain('system header');
  });

  it('renders SystemBackButton', () => {
    expect(
      renderToString(
        <GranularSafeAreaContext.Provider value={storeFor()}>
          <SystemBackButton onPress={() => {}}>
            <span>own back button</span>
          </SystemBackButton>
        </GranularSafeAreaContext.Provider>
      )
    ).toContain('native-anchor');
  });
});
