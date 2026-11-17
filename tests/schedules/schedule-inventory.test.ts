import { expect, it } from 'vitest';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { scheduleInventory, type ScheduleObservation } from '../../src/schedules/schedule-inventory.js';

it('projects both backends from the canonical graph and actual core without creating or exposing host tasks', () => {
  const s = initializedInstallation(), core = s.store.read()!;
  core.recovery.hold = false; core.configuration.desired = 'revision-1';
  s.config.context.entry = 'AGENTS.md';
  const common = { owner: 'supervisor', audience: ['coordinator'], timing: { kind: 'interval', intervalSeconds: 60 } };
  const declarations = {
    wakeup: { ...common, backend: 't3', contents: { kind: 'context', reference: 'entry' } },
    digest: { ...common, backend: 'i247', contents: { kind: 'sensors', sensors: ['capacity'], condition: 'threshold' } },
  };
  const receipt: ScheduleObservation & { webhookUrl: string } = { installationId: core.installation.id, scheduleId: 'wakeup',
    backend: 't3', schedulerId: 'actual-task', source: 'Controlled host readback', observedAt: '2026-11-17T17:00:00Z', availability: 'observed',
    enabled: true, nextRunAt: null, ownerSession: null, recipients: {}, acceptedRevision: null, timing: null, contents: null, webhookUrl: 'private' };
  const before = s.store.read();
  const result = scheduleInventory(s.config, declarations, { core, bindings: {}, observations: [receipt], availability: 'observed' });
  expect(result.schedules.map(row => row.desired.backend)).toEqual(['t3', 'i247']);
  expect(result.schedules[0]).toMatchObject({ expected: 'enabled', owner: { role: 'supervisor', threadId: null }, recipients: [{ role: 'coordinator' }] });
  expect(result.schedules[0].procedure.modelInput).toContain('AGENTS.md');
  expect(result.schedules[0].procedure.steps.join(' ')).toContain('observed scheduledTaskId');
  expect(result.schedules[1].procedure.steps.join(' ')).toContain('existing i247 schedule run/loop');
  expect(JSON.stringify(result)).not.toContain('private');
  expect(s.store.read()).toEqual(before);
  expect(result.audience).toEqual(expect.arrayContaining(['supervisor', 'coordinator']));
  expect(result.audience).not.toContain('implementer');
});

it('rejects another installation/project and keeps missing core facts unknown', () => {
  const s = initializedInstallation(), core = s.store.read()!;
  core.installation.project = 'another-project';
  const entry = { owner: 'supervisor', audience: ['coordinator'], backend: 't3',
    timing: { kind: 'once', at: '2026-11-17T17:00:00Z' }, contents: { kind: 'prompt', prompt: 'Observe only.' } };
  const result = scheduleInventory(s.config, { entry }, { core, bindings: {}, observations: [], availability: 'observed' });
  expect(result.available).toBe(false);
  expect(result.schedules[0]).toMatchObject({ expected: 'unknown', observations: [] });
});
