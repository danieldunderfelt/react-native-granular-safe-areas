// Type-level tests for `useSystemHeaderItems`: typed navigation objects (React Navigation's and Expo Router's
// `NativeStackNavigationProp`) type the items and `fallback`; untyped ones fall back to structural types. Checked by
// `tsc`; the runtime assertions only keep Jest happy.
import type {
  NativeStackHeaderItem as ReactNavigationHeaderItem,
  NativeStackNavigationOptions as ReactNavigationOptions,
  NativeStackNavigationProp as ReactNavigationProp,
} from '@react-navigation/native-stack';
import type { ParamListBase } from '@react-navigation/native';
import type {
  NativeStackHeaderItem as ExpoRouterHeaderItem,
  NativeStackNavigationOptions as ExpoRouterOptions,
  NativeStackNavigationProp as ExpoRouterProp,
} from 'expo-router';
import type {
  HeaderItemOf,
  HeaderNavigation,
  NavigationOptionsOf,
  SystemHeaderItem,
  UseSystemHeaderItemsOptions,
  UseSystemHeaderItemsResult,
  useSystemHeaderItems,
} from '../systemHeader';
import type { useSystemHeaderItems as useMockHeaderItems } from '../jest';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
function assertType<T extends true>(_value?: T) {}

type OptionsFor<Nav> = UseSystemHeaderItemsOptions<
  HeaderItemOf<NavigationOptionsOf<Nav>>,
  NavigationOptionsOf<Nav>
>;

describe('useSystemHeaderItems types', () => {
  it('uses the navigator item type for both readonly lists in the runtime and mock', () => {
    type Stack = ReactNavigationProp<ParamListBase>;
    type Router = ExpoRouterProp<ParamListBase>;
    type StackResult = ReturnType<typeof useSystemHeaderItems<Stack>>;
    type RouterResult = ReturnType<typeof useSystemHeaderItems<Router>>;
    assertType<
      Equal<
        StackResult['omittedLeftItems'],
        readonly ReactNavigationHeaderItem[]
      >
    >();
    assertType<
      Equal<
        StackResult['omittedRightItems'],
        readonly ReactNavigationHeaderItem[]
      >
    >();
    assertType<
      Equal<RouterResult, UseSystemHeaderItemsResult<ExpoRouterHeaderItem>>
    >();
    assertType<
      Equal<ReturnType<typeof useMockHeaderItems<Stack>>, StackResult>
    >();
    assertType<
      Equal<ReturnType<typeof useMockHeaderItems<Router>>, RouterResult>
    >();
    assertType<
      Equal<
        ReturnType<typeof useSystemHeaderItems<HeaderNavigation>>,
        UseSystemHeaderItemsResult
      >
    >();
    assertType<
      Equal<
        UseSystemHeaderItemsResult['omittedLeftItems'],
        readonly SystemHeaderItem[]
      >
    >();
  });

  it('infers items and fallback options from a React Navigation native-stack navigation object', () => {
    type Nav = ReactNavigationProp<ParamListBase>;
    assertType<
      Equal<NavigationOptionsOf<Nav>, Partial<ReactNavigationOptions>>
    >();
    assertType<
      Equal<HeaderItemOf<NavigationOptionsOf<Nav>>, ReactNavigationHeaderItem>
    >();
    const options: OptionsFor<Nav> = {
      headerRightItems: [
        {
          type: 'button',
          label: 'Share',
          icon: { type: 'sfSymbol', name: 'square.and.arrow.up' },
          onPress: () => {},
        },
      ],
      fallback: { headerShown: false, title: 'Trip' },
    };
    // @ts-expect-error: not a native-stack option.
    const wrong: OptionsFor<Nav> = { fallback: { notAnOption: true } };
    // @ts-expect-error: not a header item.
    const wrongItem: OptionsFor<Nav> = { headerRightItems: [{ type: 'nope' }] };
    const navigation: HeaderNavigation = {} as Nav;
    expect([options, wrong, wrongItem, navigation]).toHaveLength(4);
  });

  it("infers items and fallback options from Expo Router's navigation object", () => {
    type Nav = ExpoRouterProp<ParamListBase>;
    assertType<Equal<NavigationOptionsOf<Nav>, Partial<ExpoRouterOptions>>>();
    assertType<
      Equal<HeaderItemOf<NavigationOptionsOf<Nav>>, ExpoRouterHeaderItem>
    >();
    const navigation: HeaderNavigation = {} as Nav;
    expect(navigation).toBeDefined();
  });

  it('falls back to structural items and a plain record for untyped navigation objects', () => {
    type Untyped = { setOptions(options: unknown): void };
    assertType<Equal<NavigationOptionsOf<Untyped>, Record<string, unknown>>>();
    assertType<
      Equal<HeaderItemOf<NavigationOptionsOf<Untyped>>, SystemHeaderItem>
    >();
    type Empty = { setOptions(options: Partial<{}>): void };
    assertType<Equal<NavigationOptionsOf<Empty>, Record<string, unknown>>>();
    const options: OptionsFor<Untyped> = {
      headerRightItems: [
        { type: 'button', label: 'Share', onPress: () => {} },
        { type: 'spacing', spacing: 8 },
        { type: 'menu', label: 'More', menu: { items: [] } },
      ],
      fallback: { headerShown: false, anything: 1 },
    };
    const wrong: OptionsFor<Untyped> = {
      // @ts-expect-error: a button needs onPress.
      headerRightItems: [{ type: 'button' }],
    };
    expect([options, wrong]).toHaveLength(2);
  });
});
