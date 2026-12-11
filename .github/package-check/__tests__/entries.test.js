// Every entry point of the installed tarball loads in Jest with React Native's preset: `/jest` as it is, the others
// through the mocks in jest.setup.js. usage.test.js imports them with `import` too.
const { existsSync } = require('fs');
const { dirname, join } = require('path');

const name = 'react-native-granular-safe-areas';
const manifest = require(`${name}/package.json`);
const packageRoot = dirname(require.resolve(`${name}/package.json`));
const entries = Object.keys(manifest.exports)
  .filter((entry) => entry !== './package.json')
  .map((entry) => name + entry.slice(1));

/** Every file path in an `exports` condition tree. */
function targets(node) {
  if (typeof node === 'string') return [node];
  if (node === null) return [];
  return Object.values(node).flatMap(targets);
}

it('publishes every file the exports point to, except the sources', () => {
  for (const [entry, conditions] of Object.entries(manifest.exports)) {
    for (const target of targets(conditions)) {
      if (target.startsWith('./src/')) continue;
      expect([entry, existsSync(join(packageRoot, target))]).toEqual([
        entry,
        true,
      ]);
    }
  }
});

it('loads the CommonJS build of /jest without transforming it', () => {
  expect(require.resolve(`${name}/jest`)).toMatch(
    /lib[\\/]commonjs[\\/]jest\.js$/
  );
});

it.each(entries)('requires %s', (entry) => {
  const loaded = require(entry);
  expect(typeof loaded.SafeAreaView).toBe('function');
  expect(typeof loaded.mockSafeAreaMetrics).toBe('function');
});
