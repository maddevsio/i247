import { defineConfig } from 'vitest/config';
import config from './vitest.config.js';

export default defineConfig(env => {
  const base = config(env);
  return { ...base, test: { ...base.test, include: ['tests/conformance.test.ts', 'tests/conformance-*.test.ts'],
    exclude: [], coverage: { enabled: false } } };
});
