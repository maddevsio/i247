import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';
import config from './vitest.config.js';

export default defineConfig(env => {
  const base = config(env);
  return { ...base, test: { ...base.test,
    // Each scenario owns its processes and sandbox; retries stay sequential within it.
    maxWorkers: Math.min(2, availableParallelism()), maxConcurrency: 2, include: ['tests/cli/cli.conformance.test.ts', 'tests/cli/cli.conformance-*.test.ts'],
    exclude: [], coverage: { enabled: false } } };
});
