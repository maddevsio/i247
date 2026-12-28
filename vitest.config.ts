import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';
import { testRoots, validateTestIsolation } from './src/quality/test-isolation-policy.js';

const nonIsolatedTests = testRoots.map(root => `${root}/**/*.non-isolated.test.ts`);
const isolatedTests = testRoots.map(root => `${root}/**/*.isolated.test.ts`);
const conformanceTests = ['tests/cli/cli.conformance.test.ts', 'tests/cli/cli.conformance-*.test.ts'];

export default defineConfig(() => {
  validateTestIsolation(process.cwd());
  const override = process.env.VITEST_MAX_WORKERS;
  const maxWorkers = override
    ? Number.parseInt(override)
    : Math.max(1, Math.floor(availableParallelism() / 4));
  console.log(`Vitest max workers: ${maxWorkers}; available CPUs: ${availableParallelism()}`);
  return defineConfig({
    test: {
      maxWorkers,
      // Bundle third-party module graphs once for both projects.
      deps: { optimizer: { ssr: { enabled: true, include: ['zod', 'yaml', 'graphql'] } } },
      setupFiles: ['tests/fixtures/cache-isolation.ts'],
      projects: [
        {
          extends: true,
          test: {
            name: 'isolated',
            include: isolatedTests,
            exclude: conformanceTests,
            isolate: true,
          },
        },
        {
          extends: true,
          test: { name: 'non-isolated', include: nonIsolatedTests, exclude: conformanceTests, isolate: false },
        },
      ],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,mjs}', 'tools/**/*.ts', 'bin/*.mjs', 'scripts/build/*.mjs', 'lint-plugins/**/*.mjs'],
        reporter: ['text', 'json', 'json-summary', 'html', 'cobertura'],
        thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
    },
  });
});
