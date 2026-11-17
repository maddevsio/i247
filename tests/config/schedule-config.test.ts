import { expect, it } from 'vitest';
import { parseScheduleDeclarations, scheduleDeclarationSchema } from '../../src/config/schedule-config.js';

const wakeup = { backend: 't3', owner: 'supervisor', audience: ['coordinator'],
  timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'prompt', prompt: 'Observe the approved queue.' } };

it('validates typed recurring/one-shot declarations without runtime IDs or shell execution', () => {
  expect(scheduleDeclarationSchema.parse(wakeup)).toMatchObject({ enabled: true, graceSeconds: 60 });
  const digest = { ...wakeup, backend: 'i247', timing: { kind: 'once', at: '2026-11-17T17:00:00Z' },
    contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } };
  expect(parseScheduleDeclarations({ digest }, ['supervisor', 'coordinator'], [])).toHaveProperty('digest.backend', 'i247');
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, schedulerId: 'discovered-task' }).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...digest, contents: { kind: 'command', command: 'sh -c unsafe' } }).success).toBe(false);
});

it('refuses incompatible backend contents, unresolved roles/context and unsupported T3 cadence', () => {
  expect(() => parseScheduleDeclarations({ wakeup }, ['supervisor'], [])).toThrow('Unknown schedule role');
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, backend: 'i247' }).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, audience: ['coordinator', 'coordinator'] }).success).toBe(false);
  expect(scheduleDeclarationSchema.safeParse({ ...wakeup, timing: { kind: 'interval', intervalSeconds: 30 } }).success).toBe(false);
  const context = { ...wakeup, contents: { kind: 'context', reference: 'entry' } };
  expect(() => parseScheduleDeclarations({ context }, ['supervisor', 'coordinator'], [])).toThrow('Unknown configured context');
  expect(parseScheduleDeclarations({ context }, ['supervisor', 'coordinator'], ['entry']).context.contents.kind).toBe('context');
});
