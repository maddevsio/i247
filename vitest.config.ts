import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';
import nonIsolatedTests from './vitest.non-isolated-files.json' with { type: 'json' };

const conformanceTests = ['tests/cli/cli.conformance.test.ts', 'tests/cli/cli.conformance-*.test.ts'];

export default defineConfig(() => {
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
            include: ['tests/**/*.test.ts', 'lint-plugins/**/*.test.ts'],
            exclude: [...conformanceTests, ...nonIsolatedTests],
            isolate: true,
          },
        },
        {
          extends: true,
          test: { name: 'non-isolated', include: nonIsolatedTests, isolate: false },
        },
      ],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts', 'bin/*.mjs', 'lint-plugins/**/*.mjs'],
        reporter: ['text', 'json', 'json-summary', 'html'],
        thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
    },
  });
});
