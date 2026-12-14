#!/usr/bin/env node
// Run production geometry on the host with the same vectors and bridge payloads as JS.
// node .github/scripts/check-solvers.mjs [--ios | --android]
// iOS uses macOS CoreGraphics. Android uses a JVM with kotlinc or the compiler cached by Gradle.
import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '../..');
const tests = join(import.meta.dirname, 'solver-tests');
const work = mkdtempSync(join(tmpdir(), 'gsa-solvers-'));
const require = createRequire(import.meta.url);
const compile = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });

function androidDriver() {
  const sources = ['Insets.kt', 'RectF.kt', 'NativeChecks.kt'].map((file) =>
    join(tests, file)
  );
  const android = join(root, 'android/src/main/java/com/granularsafeareas');
  sources.push(
    ...['GSAInsets.kt', 'GSAPaddingAxis.kt', 'GSAMetricsDelivery.kt'].map(
      (file) => join(android, file)
    )
  );
  const jar = join(work, 'solver.jar');
  if (spawnSync('kotlinc', ['-version']).status === 0) {
    compile('kotlinc', [...sources, '-include-runtime', '-d', jar]);
    return ['-jar', jar];
  }
  const cache = join(
    process.env.GRADLE_USER_HOME || join(homedir(), '.gradle'),
    'caches/modules-2/files-2.1'
  );
  function cached(group, name) {
    const dir = join(cache, group, name);
    const files = readdirSync(dir, { recursive: true })
      .filter((file) => file.endsWith('.jar') && !file.endsWith('-sources.jar'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!files.length)
      throw Error(`Install kotlinc or build Android first. Missing ${name}.`);
    return join(dir, files.at(-1));
  }
  const kotlin = (name) => cached('org.jetbrains.kotlin', name);
  const stdlib = kotlin('kotlin-stdlib');
  const classpath = [
    stdlib,
    kotlin('kotlin-compiler-embeddable'),
    kotlin('kotlin-script-runtime'),
    kotlin('kotlin-reflect'),
    cached('org.jetbrains.kotlinx', 'kotlinx-coroutines-core-jvm'),
    cached('org.jetbrains', 'annotations'),
  ].join(':');
  compile('java', [
    '-cp',
    classpath,
    'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
    '-no-stdlib',
    '-no-reflect',
    '-classpath',
    stdlib,
    ...sources,
    '-d',
    jar,
  ]);
  return ['-cp', jar + ':' + stdlib, 'com.granularsafeareas.InsetsKt'];
}

function run() {
  // Compile just the pure TS inputs into an isolated folder. No package build or React Native runtime needed.
  const source = join(root, 'src');
  const program = ts.createProgram(
    [join(source, '__fixtures__/solverVectors.ts')],
    {
      rootDir: source,
      outDir: work,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      noCheck: true,
      types: [],
    }
  );
  assert.equal(program.emit().emitSkipped, false);
  const geometry = require(join(work, 'geometry.js'));
  const { visibleArea } = require(join(work, 'elementInsets.js'));
  const { intersection, translate } = require(join(work, 'rect.js'));
  const vectors = require(
    join(work, '__fixtures__/solverVectors.js')
  ).solverVectors();
  const rect = (r) => [r.x, r.y, r.width, r.height];
  const insets = (r) => [r.top, r.right, r.bottom, r.left];
  const input =
    vectors
      .map(({ element, options: o, offset }) => {
        const encode = (list) => [
          list.length,
          ...list.flatMap((r) => [
            ...rect(r),
            r.edge,
            r.side,
            r.owner,
            Number(r.band),
            Number(!r.owner || !o.covers || o.covers(r.owner)),
          ]),
        ];
        const axes =
          (o.scroll?.vertical ? 1 : 0) + (o.scroll?.horizontal ? 2 : 0);
        return [
          geometry.edgeMask(o.edges ?? geometry.EDGES, o.scrollEdges),
          axes,
          Number(o.tracking === 'dynamic'),
          Number(o.tracking === 'regions' || o.tracking === 'dynamic'),
          Number(offset),
          geometry.normalizeSpacing(o.spacing),
          ...rect(element),
          ...rect(visibleArea(o)),
          ...insets(o.padding ?? geometry.ZERO_INSETS),
          ...encode(geometry.trackedRegions(o.regions, o)),
          ...encode(geometry.trackedRegions(o.bands, o)),
          ...encode(geometry.trackedCoverage(o.regions)),
        ].join(' ');
      })
      .join('\n') + '\n';

  function compare(platform, command, args) {
    const rows = execFileSync(command, args, { input, encoding: 'utf8' })
      .trim()
      .split('\n');
    assert.equal(rows.length, vectors.length);
    vectors.forEach(({ name, element, options, offset }, i) => {
      const solve = offset
        ? geometry.safeAreaViewOffset
        : geometry.safeAreaViewInsets;
      const expected = insets(solve(element, options));
      const actual = rows[i].split(' ').map(Number);
      function close(got, want) {
        assert.ok(
          got.length === want.length &&
            got.every((n, index) => Math.abs(n - want[index]) < 0.001),
          `${platform} ${name}: got [${got}], expected [${want}]`
        );
      }
      close(actual.slice(0, 4), expected);
      if (offset) {
        const final = ([top, right, bottom, left]) => {
          const seen = intersection(
            translate(element, left - right, top - bottom),
            visibleArea(options)
          );
          return seen ? rect(seen) : [];
        };
        close(actual.slice(4), final(expected));
      }
    });
    console.log(
      `${platform} matched TypeScript on ${vectors.length} solver vectors.`
    );
  }

  if (!process.argv.includes('--android')) {
    const path = join(work, 'ios-solver');
    compile('clang++', [
      '-std=c++20',
      '-framework',
      'Foundation',
      '-framework',
      'CoreGraphics',
      join(tests, 'Insets.mm'),
      '-o',
      path,
    ]);
    compare('iOS', path, []);
  }
  if (!process.argv.includes('--ios'))
    compare('Android', 'java', androidDriver());
}

try {
  run();
} finally {
  rmSync(work, { force: true, recursive: true });
}
