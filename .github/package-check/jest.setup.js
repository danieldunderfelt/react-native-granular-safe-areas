/* global jest */
// The setup the README gives.
jest.mock('react-native-granular-safe-areas', () =>
  require('react-native-granular-safe-areas/jest')
);
jest.mock('react-native-granular-safe-areas/reanimated', () =>
  require('react-native-granular-safe-areas/jest')
);
jest.mock('react-native-granular-safe-areas/diagnostics', () =>
  require('react-native-granular-safe-areas/jest')
);
jest.mock('react-native-granular-safe-areas/testing', () =>
  require('react-native-granular-safe-areas/jest')
);
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default
);
