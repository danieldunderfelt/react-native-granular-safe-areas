// An app's test, importing as the README shows.
import { act, create } from 'react-test-renderer';
import { View } from 'react-native';
import {
  SafeAreaScope,
  SafeAreaView,
  useSafeAreaInsetsFor,
  useSystemHeaderItems,
} from 'react-native-granular-safe-areas';
import { AnimatedSafeAreaView } from 'react-native-granular-safe-areas/reanimated';
import {
  checkDiagnostics,
  useSafeAreaDiagnostics,
} from 'react-native-granular-safe-areas/diagnostics';
import {
  buildRegions,
  fixtures,
} from 'react-native-granular-safe-areas/testing';
import { mockSafeAreaMetrics } from 'react-native-granular-safe-areas/jest';

global.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => mockSafeAreaMetrics(null));

function render(element) {
  let tree;
  act(() => {
    tree = create(element);
  });
  return tree;
}

it('lays out for a recorded device', () => {
  mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
  const tree = render(
    <SafeAreaView testID="screen" edges={['right']}>
      <View />
    </SafeAreaView>
  );
  expect(tree.toJSON().props).toMatchObject({ testID: 'screen' });
  expect(tree.toJSON().props.style).toContainEqual({ paddingRight: 84 });
  act(() => tree.unmount());
});

it('renders a mocked scope, the Reanimated view and the diagnostics hook', () => {
  function Diagnostics() {
    useSafeAreaDiagnostics();
    return null;
  }
  const tree = render(
    <SafeAreaScope testID="scope" mock={fixtures.iPhoneDuoOuterPortrait}>
      <AnimatedSafeAreaView edges={['right']} />
      <Diagnostics />
    </SafeAreaScope>
  );
  expect(tree.root.findByProps({ testID: 'scope' })).toBeTruthy();
  act(() => tree.unmount());
});

it('has the geometry and the checks', () => {
  expect(buildRegions(fixtures.iPhoneDuoOuterPortrait).length).toBeGreaterThan(
    0
  );
  expect(checkDiagnostics(null).ok).toBe(false);
});

it('keeps new policy props off host views and exposes omitted actions in the packed mock', () => {
  mockSafeAreaMetrics(fixtures.iPhoneDuoOuterPortrait);
  const navigation = { setOptions: jest.fn() };
  function Screen() {
    const placement = { top: 0, height: 40 };
    const options = {
      tracking: 'dynamic',
      edges: ['right'],
      scrollable: 'horizontal',
    };
    const auto = useSafeAreaInsetsFor(placement, options);
    const ignored = useSafeAreaInsetsFor(placement, {
      ...options,
      scrollEdges: 'ignore',
    });
    const { omittedLeftItems, omittedRightItems } = useSystemHeaderItems(
      navigation,
      { enabled: false }
    );
    return (
      <SafeAreaView
        tracking="dynamic"
        scrollEdges="ignore"
        testID={[
          auto.right,
          ignored.right,
          omittedLeftItems.length,
          omittedRightItems.length,
        ].join(',')}
      />
    );
  }
  const tree = render(<Screen />);
  const props = tree.toJSON().props;
  expect(props.testID).toBe('84,0,0,0');
  expect(props).not.toHaveProperty('tracking');
  expect(props).not.toHaveProperty('scrollEdges');
  act(() => tree.unmount());
});
