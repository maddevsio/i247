import { timingBrief } from '../../src/sensors/timing-summary.js';
import { expect, it } from 'vitest';

it('labels the lifetime run average explicitly in the coordinator digest', () => {
  expect(timingBrief('coordinator-turn-rate', { turnsPerHour: 6, window: 'lifetime' })).toBe('6 turns/h (lifetime)');
  expect(timingBrief('coordinator-turn-rate', { turnsPerHour: 6 })).toBe('6 turns/h');
});
