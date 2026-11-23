import { z } from 'zod';
import { expect, it } from 'vitest';
import { durationBrief } from '../../src/sensors/duration-brief.js';
import { renderSense } from '../../src/sensors/sense.js';

const customSensorJsonSchema = z.toJSONSchema(z.record(z.string(), z.json()));

it('renders sensor durations as whole hours/minutes while preserving counts', () => {
  expect(durationBrief(5815900)).toBe('1h36m');
  expect(durationBrief(85432500)).toBe('23h43m');
  expect(durationBrief(0)).toBe('0m');
  expect(durationBrief(59999)).toBe('0m');
  expect(durationBrief(60000)).toBe('1m');
  expect(renderSense({ version: 1, kind: 'sense', project: 'example', observedAt: '', sensors: [{
    id: 'custom', status: 'observed', audience: [], schema: customSensorJsonSchema, actNow: false, thresholds: [],
    data: { elapsedMs: 5820000, nested: { duration_ms: 120000 }, count: 42 },
  }] })).toContain('elapsedMs=1h37m nested.duration_ms=2m count=42');
});
