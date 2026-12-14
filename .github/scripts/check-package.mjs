#!/usr/bin/env node
// Checks the package as it would be published, the way an app's tests use it: packs it (build it first, with
// `pnpm prepare`), installs the tarball into a throwaway project with React Native's Jest preset, and runs the tests in
// .github/package-check there, which load every entry point as the README says to.
//
//   pnpm prepare && pnpm check:package [--keep]
//
// Check Jest on the current toolchain and production bundles on the minimum supported React Native.
// Use --keep to leave the generated projects in the temporary directory for a closer look.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const keep = process.argv.includes('--keep');

if (!existsSync(join(root, 'lib', 'commonjs', 'jest.js'))) {
  console.error('No build in lib/ to pack: run `pnpm prepare` first.');
  process.exit(1);
}

const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit' });

// Exercise the real export conditions in both module formats. Check declarations
// in this package, leaving peers' own unrelated type errors to those projects.
function checkTypes(project, withAnimation, nodeNext = false) {
  const name = 'react-native-granular-safe-areas';
  const source = `
    import {
      SafeAreaView, useSystemHeaderItems, useSafeAreaRegions,
      type SafeAreaViewProps, type SafeAreaTracking, type SafeAreaScrollEdges,
    } from '${name}';
    import { getDiagnostics } from '${name}/diagnostics';
    import { fixtures } from '${name}/testing';
    import { mockSafeAreaMetrics, type AnimatedSafeAreaViewProps } from '${name}/jest';
    mockSafeAreaMetrics(null);
    const tracking: SafeAreaTracking = 'regions';
    const scrollEdges: SafeAreaScrollEdges = 'ignore';
    const view: SafeAreaViewProps = {tracking, scrollEdges};
    const animated: AnimatedSafeAreaViewProps = {...view, tracking: 'dynamic'};
    const result = useSystemHeaderItems({ setOptions() {} }, {maxVerticalItems: 'auto'});
    result.omittedRightItems.map(item => item.type);
    // @ts-expect-error a snapshot frame is read-only
    useSafeAreaRegions()[0].frame.x = 0;
    // @ts-expect-error the old boolean prop has been removed
    const old: SafeAreaViewProps = {granular:true};
    // @ts-expect-error an explicit choice is required instead of a boolean
    const invalid: SafeAreaViewProps = {scrollEdges:false};
    declare const props: AnimatedSafeAreaViewProps;
    const inset: number | undefined = props.insets?.get().top;
    ${
      withAnimation
        ? `import type { AnimatedSafeAreaViewProps as Real } from '${name}/reanimated';
    declare const real: Real;
    const mock: AnimatedSafeAreaViewProps = real;
    const animation: Real = props;`
        : ''
    }
  `;
  const roots = ['consumer.cts', 'consumer.mts'].map((file) =>
    join(project, file)
  );
  for (const file of roots) writeFileSync(file, source);
  const program = ts.createProgram(roots, {
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    module: nodeNext ? ts.ModuleKind.NodeNext : ts.ModuleKind.Preserve,
    moduleResolution: nodeNext
      ? ts.ModuleResolutionKind.NodeNext
      : ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ESNext,
    types: [],
    jsx: ts.JsxEmit.ReactJSX,
  });
  const library = join(project, 'node_modules', name);
  const owned = program
    .getSourceFiles()
    .filter(
      ({ fileName }) => roots.includes(fileName) || fileName.startsWith(library)
    );
  if (
    owned.filter(({ fileName }) => fileName.endsWith('/jest.d.ts')).length !== 2
  ) {
    throw new Error('Expected both CommonJS and ESM Jest declarations.');
  }
  const errors = owned.flatMap((file) => [
    ...program.getSyntacticDiagnostics(file),
    ...program.getSemanticDiagnostics(file),
  ]);
  if (errors.length)
    throw new Error(
      ts.formatDiagnostics(errors, {
        getCanonicalFileName: (file) => file,
        getCurrentDirectory: () => project,
        getNewLine: () => '\n',
      })
    );
}

// Exercise the minimum supported React Native without installing the optional animation peers.
// Generate both native interfaces from the actual contents of the tarball.
function checkMinimum(work, tarball, dev) {
  const project = join(work, 'minimum');
  mkdirSync(project);
  const dependency = 'react-native-granular-safe-areas';
  const rn = '0.82.0';
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      name: 'minimum-rn-consumer',
      private: true,
      dependencies: {
        'react': '19.1.1',
        '@types/react': '19.1.10',
        'react-native': rn,
        '@react-native/babel-preset': rn,
        '@react-native/metro-config': rn,
        'react-native-safe-area-context': dev['react-native-safe-area-context'],
        [dependency]: 'file:../' + tarball,
      },
    })
  );
  run(
    'npm',
    ['install', '--no-audit', '--no-fund', '--ignore-scripts'],
    project
  );
  checkTypes(project, false);
  const cli = 'node_modules/@react-native/codegen/lib/cli';
  run(
    'node',
    [
      cli + '/combine/combine-js-to-schema-cli.js',
      'schema.json',
      'node_modules/' + dependency + '/src/specs',
    ],
    project
  );
  run(
    'node',
    [
      cli + '/generators/generate-all.js',
      'schema.json',
      'GranularSafeAreasSpec',
      'generated',
      'com.granularsafeareas',
    ],
    project
  );
  const { modules } = JSON.parse(
    readFileSync(join(project, 'schema.json'), 'utf8')
  );
  if (Object.keys(modules).length !== 5)
    throw Error('Incomplete codegen schema');
  cpSync(
    join(root, '.github/package-check/babel.config.js'),
    join(project, 'babel.config.js')
  );
  writeFileSync(
    join(project, 'entry.js'),
    `
    import {SafeAreaView} from '${dependency}';
    import {getDiagnostics} from '${dependency}/diagnostics';
    import {fixtures} from '${dependency}/testing';
    global.example={SafeAreaView,getDiagnostics,fixtures};
  `
  );
  cpSync(
    join(root, '.github/package-check/metro.cjs'),
    join(project, 'metro.cjs')
  );
  run('node', ['metro.cjs'], project);
}

const work = realpathSync(
  mkdtempSync(join(tmpdir(), 'granular-safe-areas-package-'))
);
let failed = false;
try {
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', work], root);
  const tarball = readdirSync(work).find((file) => file.endsWith('.tgz'));
  if (!tarball) throw new Error('npm pack wrote no tarball.');

  const { devDependencies: dev } = JSON.parse(
    readFileSync(join(root, 'package.json'), 'utf8')
  );
  const project = join(work, 'project');
  cpSync(join(root, '.github', 'package-check'), project, { recursive: true });
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify(
      {
        name: 'granular-safe-areas-package-check',
        private: true,
        devDependencies: {
          '@react-native/babel-preset': dev['@react-native/babel-preset'],
          // The preset ships with each React Native release, in the same version.
          '@react-native/jest-preset': dev['react-native'],
          '@types/react': dev['@types/react'],
          'jest': dev.jest,
          'react': dev.react,
          'react-native': dev['react-native'],
          'react-native-granular-safe-areas': `file:../${tarball}`,
          'react-native-safe-area-context':
            dev['react-native-safe-area-context'],
          'react-test-renderer': dev['react-test-renderer'],
        },
      },
      null,
      2
    )
  );
  run(
    'npm',
    ['install', '--no-audit', '--no-fund', '--ignore-scripts'],
    project
  );
  checkTypes(project, false);
  checkTypes(project, false, true);
  run('npx', ['jest', '--ci'], project);
  run(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      ...['react-native-reanimated', 'react-native-worklets'].map(
        (pkg) => `${pkg}@${dev[pkg]}`
      ),
    ],
    project
  );
  checkTypes(project, true);
  checkTypes(project, true, true);
  checkMinimum(work, tarball, dev);
} catch (error) {
  failed = true;
  console.error(error instanceof Error ? error.message : error);
} finally {
  if (keep) {
    console.log(`Left the project in ${work}`);
  } else {
    rmSync(work, { recursive: true, force: true });
  }
}
process.exit(failed ? 1 : 0);
