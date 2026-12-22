import { expect, it } from 'vitest';
import { scheduleDeclarationsSchema, scheduleDeclarationSchema } from '../../src/config/schedule-config.js';

const wakeup = { backend: 't3', owner: 'supervisor', audience: ['coordinator'],
  timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'prompt', prompt: 'Observe the approved queue.' } };

it('validates typed recurring/one-shot declarations without runtime IDs or shell execution', () => {
  expect(scheduleDeclarationSchema.parse(wakeup)).toMatchObject({ enabled: true, graceSeconds: 60 });
  const digest = { ...wakeup, backend: 'i247', timing: { kind: 'once', at: '2026-11-17T17:00:00Z' },
    contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } };
  expect(scheduleDeclarationsSchema.parse({ digest })).toHaveProperty('digest.delivery', 'queue');
  expect(scheduleDeclarationSchema.parse({ ...digest, delivery: 'steer', steerWhen: 'urgent' })).toMatchObject({ delivery: 'steer', steerWhen: 'urgent' });
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, delivery: 'steer' }).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...digest, steerWhen: 'always' }).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, schedulerId: 'discovered-task' }).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...digest, contents: { kind: 'command', command: 'sh -c unsafe' } }).success).toBe(false);
});

it('refuses incompatible backend contents, duplicate audiences and unsupported T3 cadence', () => {
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, backend: 'i247' }).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, audience: ['coordinator', 'coordinator'] }).success).toBe(false);
  const tooShort = { ...wakeup, timing: { kind: 'interval', intervalSeconds: 30 } };
  expect(scheduleDeclarationSchema.safeParse(tooShort).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...tooShort, backend: 'ade' }).success).toBe(false);
});

it.each([300, 3600, 7200, 86400, 604800])('accepts exact Orca cron intervals of %s seconds', intervalSeconds => {
  const timing = { kind: 'interval', intervalSeconds };
  expect(scheduleDeclarationSchema.parse({ ...wakeup, backend: 'orca', timing }).timing).toEqual(timing);
});

it.each([90, 5400, 201600, 259200])('leaves interval %s portable and refuses it for explicit Orca', intervalSeconds => {
  const timing = { kind: 'interval', intervalSeconds };
  expect(scheduleDeclarationSchema.parse({ ...wakeup, backend: 'ade', timing }).timing).toEqual(timing);
  expect(() => scheduleDeclarationSchema.parse({ ...wakeup, backend: 'orca', timing })).toThrow('Orca RRULE does not support interval multipliers');
});
