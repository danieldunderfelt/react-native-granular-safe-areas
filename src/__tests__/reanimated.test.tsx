// Tests the real AnimatedSafeAreaView on the JS-measured path (web / no native view).
jest.mock('react-native', () => {
  const { createElement } = jest.requireActual('react');
  const host =
    (name: string) =>
    (props: Record<string, unknown>): unknown =>
      createElement(name, props);
  const flatten = (style: unknown): unknown =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flatten))
      : (style ?? undefined);
  return {
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: {
      create: <T,>(styles: T) => styles,
      flatten,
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

jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  return {
    __esModule: true,
    default: {
      createAnimatedComponent: <T,>(Component: T) => Component,
    },
    useSharedValue: <T,>(initial: T) => {
      const ref = useRef({ value: initial });
      return ref.current;
    },
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useEvent: (fn: unknown) => fn,
  };
});

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
    fn(...args),
}));

import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { fixtures } from '../fixtures';
import { AnimatedSafeAreaView } from '../reanimated';
import { SafeAreaScope } from '../SafeAreaScope';
import { useParentSafeArea } from '../SafeAreaView';
import type { Rect } from '../types';

const consoleError = console.error;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const duo = fixtures.iPhoneDuoOuterPortrait;
const SCREEN: Rect = { x: 0, y: 0, width: duo.width, height: duo.height };
const mounted: ReactTestRenderer[] = [];

/**
 * Simulates a browser's `getBoundingClientRect`: includes the view's own `translateX` / `translateY` transform.
 */
function transformedRect(base: Rect, style: unknown): Rect {
  const list = Array.isArray(style) ? style.flat(Infinity) : [style];
  let dx = 0;
  let dy = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const transform = (item as { transform?: unknown }).transform;
    if (!Array.isArray(transform)) continue;
    for (const step of transform) {
      if (step && typeof step === 'object') {
        if (typeof (step as { translateX?: unknown }).translateX === 'number') {
          dx += (step as { translateX: number }).translateX;
        }
        if (typeof (step as { translateY?: unknown }).translateY === 'number') {
          dy += (step as { translateY: number }).translateY;
        }
      }
    }
  }
  return {
    x: base.x + dx,
    y: base.y + dy,
    width: base.width,
    height: base.height,
  };
}

function renderWithRect(
  element: ReactElement,
  badgeRect: Rect,
  readPadding?: () => number
) {
  let latestStyle: unknown;
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element, {
      createNodeMock: (node) => {
        const props = node.props as { testID?: string; style?: unknown };
        if (props.testID === 'badge') {
          latestStyle = props.style;
          return {
            ownerDocument: readPadding
              ? {
                  defaultView: {
                    getComputedStyle: () => ({
                      paddingRight: readPadding() + 'px',
                      paddingTop: '0px',
                      paddingBottom: '0px',
                      paddingLeft: '0px',
                    }),
                  },
                }
              : undefined,
            getBoundingClientRect: () =>
              transformedRect(badgeRect, latestStyle),
          };
        }
        return { getBoundingClientRect: () => SCREEN };
      },
    });
  });
  mounted.push(renderer);
  const host = () =>
    renderer.root.find(
      (node) => node.props.testID === 'badge' && typeof node.type === 'string'
    );
  const triggerLayout = () => {
    latestStyle = host().props.style;
    act(() => {
      host().props.onLayout?.({ nativeEvent: { layout: badgeRect } });
    });
  };
  return { renderer, host, triggerLayout };
}

afterEach(() => {
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
});

describe('AnimatedSafeAreaView (JS-measured path)', () => {
  it('cancels its own offset transform out of subsequent measurements and passes zero insets to children', () => {
    // Badge sits inside the Duo's right status cluster (x: 390..450, y: 20..50).
    const badgeRect: Rect = { x: 390, y: 20, width: 60, height: 30 };
    const parentSeen = jest.fn();
    const renderPropSeen = jest.fn();
    const onInsetsChange = jest.fn();

    function Child() {
      parentSeen(useParentSafeArea({ paddingRight: 8 }));
      return null;
    }

    const { host, triggerLayout } = renderWithRect(
      <SafeAreaScope mock={duo}>
        <AnimatedSafeAreaView
          testID="badge"
          tracking="dynamic"
          mode="offset"
          edges={['right']}
          onInsetsChange={onInsetsChange}
        >
          {(ctx) => {
            renderPropSeen(ctx.insets);
            return <Child />;
          }}
        </AnimatedSafeAreaView>
      </SafeAreaScope>,
      badgeRect
    );

    // 450 - 382 = 68 pt overlap with right status cluster.
    expect(onInsetsChange).toHaveBeenLastCalledWith({
      top: 0,
      right: 68,
      bottom: 0,
      left: 0,
    });
    expect(host().props.style).toEqual([
      undefined,
      { transform: [{ translateX: -68 }, { translateY: 0 }] },
    ]);

    // Measuring again while translated by -68 must keep the exact same 68 pt inset (no oscillation back to 0).
    triggerLayout();
    expect(onInsetsChange).toHaveBeenLastCalledWith({
      top: 0,
      right: 68,
      bottom: 0,
      left: 0,
    });
    expect(host().props.style).toEqual([
      undefined,
      { transform: [{ translateX: -68 }, { translateY: 0 }] },
    ]);

    // In offset mode, both render-prop children and `useParentSafeArea` receive zero insets.
    expect(renderPropSeen).toHaveBeenLastCalledWith({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    expect(parentSeen).toHaveBeenLastCalledWith({
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      style: null,
    });
  });

  it('leaves nothing for the content to apply in padding mode, where it applies the insets itself', () => {
    const seen = jest.fn();
    function Content() {
      seen(useParentSafeArea({ paddingRight: 8 }));
      return null;
    }
    renderWithRect(
      <SafeAreaScope mock={duo}>
        <AnimatedSafeAreaView testID="badge" edges={['right']}>
          <Content />
        </AnimatedSafeAreaView>
        <AnimatedSafeAreaView testID="none" mode="none" edges={['right']}>
          <Content />
        </AnimatedSafeAreaView>
      </SafeAreaScope>,
      SCREEN
    );
    const insets = { top: 0, right: 84, bottom: 0, left: 0 };
    expect(seen).toHaveBeenCalledWith({ insets, style: null });
    expect(seen).toHaveBeenCalledWith({ insets, style: { paddingRight: 92 } });
  });

  it('skips the sideways corner exit in padding mode when own top padding clears the top band', () => {
    const inner = fixtures.iPhoneDuoInnerPortrait;
    const onInsetsChange = jest.fn();
    renderWithRect(
      <SafeAreaScope mock={inner}>
        <AnimatedSafeAreaView
          testID="header"
          tracking="regions"
          edges={['left', 'right']}
          spacing={16}
          style={{ paddingTop: 90, paddingHorizontal: 16 }}
          onInsetsChange={onInsetsChange}
        />
      </SafeAreaScope>,
      { x: 0, y: 0, width: inner.width, height: 138 }
    );
    expect(onInsetsChange).toHaveBeenLastCalledWith({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
  });
});

test('swap external shared value after layout', () => {
  const a = { value: { top: 0, right: 0, left: 0, bottom: 0 } },
    b = { value: { top: 0, right: 0, left: 0, bottom: 0 } };
  const el = (value: typeof a) => (
    <SafeAreaScope mock={duo}>
      <AnimatedSafeAreaView
        mode="none"
        insets={value as never}
        testID="badge"
        tracking="regions"
        edges={['right']}
      />
    </SafeAreaScope>
  );
  const { renderer } = renderWithRect(el(a), {
    x: 390,
    y: 20,
    width: 60,
    height: 30,
  });
  expect(a.value.right).toBe(68);
  act(() => renderer.update(el(b)));
  expect(b.value).toEqual(a.value);
});

test('a measured animated pill holds its padding when growing towards a region', () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const badge = { x: 330, y: 40, width: 60, height: 30 };
    const onInsetsChange = jest.fn();
    const { triggerLayout } = renderWithRect(
      <SafeAreaScope mock={duo}>
        <AnimatedSafeAreaView
          testID="badge"
          edges={['right']}
          tracking="regions"
          onInsetsChange={onInsetsChange}
        />
      </SafeAreaScope>,
      badge
    );
    expect(onInsetsChange.mock.lastCall[0].right).toBe(8);
    badge.width += 8;
    triggerLayout();
    triggerLayout();
    expect(onInsetsChange.mock.lastCall[0].right).toBe(8);
    expect(onInsetsChange).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

test('intermediate CSS padding and spring overshoot keep the original target', () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const badge = { x: 330, y: 40, width: 60, height: 30 };
    const onInsetsChange = jest.fn();
    const { triggerLayout } = renderWithRect(
      <SafeAreaScope mock={duo}>
        <AnimatedSafeAreaView
          testID="badge"
          edges={['right']}
          tracking="regions"
          onInsetsChange={onInsetsChange}
        />
      </SafeAreaScope>,
      badge,
      () => badge.width - 60
    );
    for (const amount of [2, 6, 9, 8, 8]) {
      badge.width = 60 + amount;
      triggerLayout();
      expect(onInsetsChange.mock.lastCall[0].right).toBe(8);
    }
    expect(onInsetsChange).toHaveBeenCalledTimes(1);
    badge.x -= 50;
    triggerLayout();
    expect(onInsetsChange.mock.lastCall[0].right).toBe(0);
  } finally {
    warn.mockRestore();
  }
});
