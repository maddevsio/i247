import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { validateTestIsolation } from '../../src/quality/test-isolation-policy.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

function testTree(paths: string[]) {
  const directory = temporaryDirectory('test-isolation-policy-');
  onTestFinished(directory.remove);
  mkdirSync(join(directory.path, 'lint-plugins'));
  for (const path of paths) {
    const file = join(directory.path, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, '');
  }
  return directory.path;
}

it('allows explicitly classified tests and the dedicated conformance files', () => {
  const root = testTree([
    'tests/cli/cli.conformance.test.ts', 'tests/cli/cli.conformance-fixtures.test.ts',
    'tests/config/read.isolated.test.ts', 'lint-plugins/check.non-isolated.test.ts', 'tests/README.md',
  ]);
  expect(() => validateTestIsolation(root)).not.toThrow();
});

it('reports missing, repeated, misplaced, and conflicting isolation markers', () => {
  const paths = [
    'tests/cli/cli.conformance-fixtures.isolated.test.ts',
    'tests/config/repeated.isolated.isolated.test.ts',
    'tests/config/conflicting.non-isolated.isolated.test.ts',
    'tests/config/misplaced.isolated.case.test.ts',
    'tests/config/unmarked.test.ts',
  ];
  const root = testTree(paths);
  expect(() => validateTestIsolation(root)).toThrow(paths.sort().join('\n'));
});
