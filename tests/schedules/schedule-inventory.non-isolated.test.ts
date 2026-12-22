import { expect, it } from 'vitest';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { completedOnce, scheduleInventory, type ScheduleObservation } from '../../src/schedules/schedule-inventory.js';
import { schedulePair } from '../fixtures/schedule-fixture.js';

it('projects both backends from the canonical graph and actual core without creating or exposing host tasks', () => {
  const s = initializedInstallation(), core = s.store.read()!;
  core.recovery.hold = false; core.configuration.desired = 'revision-1';
  s.config.context.entry = 'AGENTS.md';
  const declarations = schedulePair('supervisor', ['coordinator'], 'threshold');
  const receipt: ScheduleObservation & { webhookUrl: string } = { installationId: core.installation.id, scheduleId: 'wakeup',
    backend: 't3', schedulerId: 'actual-task', source: 'Controlled host readback', observedAt: '2026-11-17T17:00:00Z', availability: 'observed',
    enabled: true, nextRunAt: null, ownerSession: null, recipients: {}, acceptedRevision: null, timing: null,
    contents: { kind: 'context', reference: 'entry' }, webhookUrl: 'private' };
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
  const completed = { ...receipt, timing: { kind: 'once' as const, at: receipt.observedAt }, completedAt: receipt.observedAt,
    lastAttempt: { at: receipt.observedAt, result: 'success' as const } };
  expect(completedOnce(completed, core)).toBe(true);
  expect(completedOnce({ ...completed, availability: 'unavailable' }, core)).toBe(false);
  expect(completedOnce({ ...completed, completedAt: 'unreadable' }, core)).toBe(false);
  expect(completedOnce({ ...completed, lastAttempt: { at: receipt.observedAt, result: 'unknown' } }, core)).toBe(false);
  expect(completedOnce(receipt, core)).toBe(false);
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

it('uses established native routing for portable timers and keeps local digest procedures', () => {
  const s = initializedInstallation();
  const { digest, wakeup } = schedulePair('supervisor', ['coordinator'], 'threshold');
  const timer = { ...wakeup, backend: 'ade', contents: { kind: 'prompt', prompt: 'Read the current state.' } };
  const context = { core: s.store.read()!, bindings: {}, observations: [], availability: 'observed' as const };
  const inventory = (planningBackend?: 't3' | 'orca') => scheduleInventory(s.config, { timer, digest }, { ...context, planningBackend }).schedules;
  expect(inventory()[0]).toMatchObject({ effectiveBackend: null, procedure: { steps: [expect.stringContaining('selected ADE')] } });
  expect(inventory('t3')[0].procedure.steps.join(' ')).toContain('schedule_task');
  const [orca, local] = inventory('orca');
  expect(orca.procedure.steps.join(' ')).toContain('Workspace Automation with Chat + Reuse');
  expect(local.procedure.steps.join(' ')).toContain('i247 schedule run/loop');
});
