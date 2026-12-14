// Bundle the installed tarball from the consumer directory without starting a development server.
const { getDefaultConfig } = require('@react-native/metro-config');
const metro = require('metro');

async function bundle() {
  const config = getDefaultConfig(__dirname);
  config.maxWorkers = 2;
  config.watchFolders = [__dirname];
  config.resolver.useWatchman = false;
  for (const platform of ['android', 'ios']) {
    await metro.runBuild(config, {
      entry: 'entry.js',
      platform,
      dev: false,
      minify: true,
      out: platform + '.bundle',
    });
  }
}
bundle().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
