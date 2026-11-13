import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig(() => {
  const override = process.env.VITEST_MAX_WORKERS;
  const maxWorkers = override
    ? Number.parseInt(override)
    : Math.max(1, Math.floor(availableParallelism() / 4));
  console.log(`Vitest max workers: ${maxWorkers}; available CPUs: ${availableParallelism()}`);
  return defineConfig({
    test: {
      maxWorkers,
      // Bundle third-party module graphs once; test files retain ordinary isolation.
      deps: { optimizer: { ssr: { enabled: true, include: ['zod', 'yaml', 'graphql'] } } },
      setupFiles: ['tests/fixtures/cache-isolation.ts'],
      include: ['tests/**/*.test.ts'],
      exclude: ['tests/cli/cli.conformance.test.ts', 'tests/cli/cli.conformance-*.test.ts'],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts', 'bin/*.mjs'],
        reporter: ['text', 'json', 'json-summary', 'html'],
        thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
    },
  });
});
