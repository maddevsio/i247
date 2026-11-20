import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

// These files are eligible to reuse a worker across test files.
const sharedWorkerTests = [
  'tests/adr/adr-catalog.adr-validation.test.ts',
  'tests/adr/adr-catalog.project-references.test.ts',
  'tests/config/config-application-store.test.ts',
  'tests/config/config-application.test.ts',
  'tests/config/config-diagnostics.test.ts',
  'tests/config/config-reference.test.ts',
  'tests/config/config-source.test.ts',
  'tests/config/config.capacity-profile.test.ts',
  'tests/config/config.ci-job-membership.test.ts',
  'tests/config/config.config-validation.test.ts',
  'tests/config/config.delivery-freshness.test.ts',
  'tests/config/config.labels.test.ts',
  'tests/config/desired-config.test.ts',
  'tests/config/execution-topology/schema.test.ts',
  'tests/config/execution-topology/validate.test.ts',
  'tests/config/human-contact.test.ts',
  'tests/config/policy-resolve.test.ts',
  'tests/config/policy.test.ts',
];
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
            include: ['tests/**/*.test.ts'],
            exclude: [...conformanceTests, ...sharedWorkerTests],
            isolate: true,
          },
        },
        {
          extends: true,
          test: { name: 'shared-worker', include: sharedWorkerTests, isolate: false },
        },
      ],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts', 'bin/*.mjs'],
        reporter: ['text', 'json', 'json-summary', 'html'],
        thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
    },
  });
});
