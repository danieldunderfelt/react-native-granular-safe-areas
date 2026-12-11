#!/usr/bin/env node
// Checks the package as it would be published, the way an app's tests use it: packs it (build it first, with
// `pnpm prepare`), installs the tarball into a throwaway project with React Native's Jest preset, and runs the tests in
// .github/package-check there, which load every entry point as the README says to.
//
//   pnpm prepare && pnpm check:package [--keep]
//
// The project gets the versions of Jest, React and React Native this repository is developed with. `--keep` leaves it
// in the temporary directory for a closer look.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const keep = process.argv.includes('--keep');

if (!existsSync(join(root, 'lib', 'commonjs', 'jest.js'))) {
  console.error('No build in lib/ to pack: run `pnpm prepare` first.');
  process.exit(1);
}

const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit' });

const work = mkdtempSync(join(tmpdir(), 'granular-safe-areas-package-'));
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
  run('npx', ['jest', '--ci'], project);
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
