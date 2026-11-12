import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig(() => {
  const override = process.env.VITEST_MAX_WORKERS;
  const maxWorkers = override
    ? Number.parseInt(override)
    : process.env.CI ? undefined : Math.max(1, Math.floor(availableParallelism() / 4));
  if (maxWorkers !== undefined) console.log(`Vitest max workers: ${maxWorkers}`);
  return defineConfig({
    test: {
      maxWorkers,
      setupFiles: ['tests/cache-isolation.ts'],
      include: ['tests/**/*.test.ts'],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.ts'],
        reporter: ['text', 'json', 'json-summary', 'html'],
        thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
    },
  });
});
