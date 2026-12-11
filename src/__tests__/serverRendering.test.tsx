// Rendering on a server, as a static web export does (Expo Router's `web.output: 'static'`): every hook that reads a
// store has to give React a snapshot to render with there.
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    (props: Record<string, unknown>): unknown =>
      createElement(name, { 'data-testid': props.testID }, props.children);
  return {
    View: host('div'),
    Pressable: host('button'),
    Text: host('span'),
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      flatten: (style: unknown) => style,
      hairlineWidth: 1,
      absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0 },
    },
    Platform: { OS: 'web' },
    Dimensions: {
      get: () => ({ width: 0, height: 0 }),
      addEventListener: () => ({ remove() {} }),
    },
    I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true },
    ScrollView: {},
    AppState: {
      currentState: 'active',
      addEventListener: () => ({ remove() {} }),
    },
  };
});
jest.mock('react-native-safe-area-context', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const SafeAreaInsetsContext = createContext(null);
  const SafeAreaFrameContext = createContext(null);
  return {
    initialWindowMetrics: null,
    SafeAreaInsetsContext,
    SafeAreaFrameContext,
    useSafeAreaInsets: () => useContext(SafeAreaInsetsContext),
    useSafeAreaFrame: () => useContext(SafeAreaFrameContext),
  };
});

import type { ReactElement } from 'react';
import { useSafeAreaDiagnostics } from '../diagnosticsHook';
import { fixtures } from '../fixtures';
import {
  useGranularSafeAreaMetrics,
  useSafeAreaDevice,
  useSafeAreaInsetsFor,
  useSafeAreaRegions,
  useSystemBars,
} from '../hooks';
import { SafeAreaDebugOverlay } from '../SafeAreaDebugOverlay';
import { SafeAreaScope } from '../SafeAreaScope';
import { SafeAreaView, useSafeAreaStyle } from '../SafeAreaView';

// React DOM's server renderer, which ships without types here.
const { renderToString } = require('react-dom/server') as {
  renderToString: (element: ReactElement) => string;
};

const duo = fixtures.iPhoneDuoOuterPortrait;

function Hooks({ seen }: { seen: jest.Mock }) {
  const diagnostics = useSafeAreaDiagnostics({ enabled: false });
  seen({
    fallbackActive: diagnostics.fallbackActive,
    regions: useSafeAreaRegions(),
    metrics: useGranularSafeAreaMetrics(),
    device: useSafeAreaDevice().type,
    tabBar: useSystemBars().tabBar.edge,
    insets: useSafeAreaInsetsFor({ top: 0, height: 56 }),
  });
  return useSafeAreaStyle({ edges: ['right'] }).probe;
}

describe('rendering on a server', () => {
  it('renders the components and hooks with what the store has before the first frame', () => {
    const seen = jest.fn();
    const html = renderToString(
      <>
        <Hooks seen={seen} />
        <SafeAreaView testID="view" edges={['right']}>
          <SafeAreaDebugOverlay />
        </SafeAreaView>
        <SafeAreaScope testID="scope" mock={duo} debug>
          <Hooks seen={seen} />
        </SafeAreaScope>
      </>
    );
    expect(html).toContain('data-testid="view"');
    expect(html).toContain('data-testid="scope"');
    expect(html).toContain('not measured yet');
    expect(seen).toHaveBeenCalledTimes(2);
    // Layout effects don't run on a server, so even the mocked scope hasn't published yet.
    expect(seen).toHaveBeenLastCalledWith({
      // The web only has bands.
      fallbackActive: true,
      regions: [],
      metrics: null,
      device: 'unknown',
      tabBar: 'bottom',
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
    });
  });
});
