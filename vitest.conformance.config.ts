import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';
import config from './vitest.config.js';

export default defineConfig(env => {
  const base = config(env);
  const test = { ...base.test };
  delete test.projects;
  return { ...base, test: { ...test,
    // Each scenario owns its processes and sandbox; retries stay sequential within it.
    maxWorkers: Math.min(2, availableParallelism()), maxConcurrency: 2, include: ['tests/cli/cli.conformance.test.ts', 'tests/cli/cli.conformance-*.test.ts'],
    exclude: [], coverage: { enabled: false } } };
});
