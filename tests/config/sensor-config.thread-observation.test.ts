import { expect, it } from 'vitest';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';

it('keeps generic defaults and requires explicit opt-in worker/source settings', () => {
  expect(sensorConfigSchema.parse({}).threadObservation).toBeUndefined();
  expect(sensorConfigSchema.parse({ threadObservation: { workerRoles: ['builder'], freshnessMs: 30000,
    contextSourcePath: '/configured/read-only.sqlite' } }).threadObservation).toEqual({
    workerRoles: ['builder'], freshnessMs: 30000, contextSourcePath: '/configured/read-only.sqlite' });
  expect(sensorConfigSchema.parse({ threadObservation: {} }).threadObservation).toEqual({ workerRoles: [] });
  expect(sensorConfigSchema.safeParse({ threadObservation: { freshnessMs: -1 } }).success).toBe(false);
});
