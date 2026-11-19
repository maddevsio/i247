import { expect, it } from 'vitest';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { notificationsSchema } from '../../src/config/notification-config.js';
import { scheduleDeclarationSchema } from '../../src/config/schedule-config.js';
import { registerBinding, resolveBinding } from '../../src/config/state/bindings.js';
import { scheduleInventory, type ScheduleObservation } from '../../src/schedules/schedule-inventory.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { scheduleComparison } from '../../src/schedules/schedule-comparison.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import { renderScheduleHealth, scheduleHealth } from '../../src/schedules/schedule-health.js';

const at = '2026-11-17T17:00:00Z', now = Date.parse(at);
function scenario(backend: 't3' | 'i247') {
  const s = initializedInstallation(), core = s.store.read()!;
  core.recovery.hold = false; core.configuration.desired = 'rev';
  for (const role of ['supervisor', 'coordinator']) registerBinding(s.config, role, `${role}-thread`, 'Controlled actual host receipt');
  const bindings = Object.fromEntries(['supervisor', 'coordinator'].map(role => [role, resolveBinding(s.config, role)]));
  const declaration = scheduleDeclarationSchema.parse({ backend, owner: 'supervisor', audience: ['coordinator'], enabled: true,
    timing: { kind: 'interval', intervalSeconds: 60 }, graceSeconds: 5,
    contents: backend === 't3' ? { kind: 'prompt', prompt: 'Read current task status.' }
      : { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } });
  const observation: ScheduleObservation = { installationId: core.installation.id, scheduleId: 'tick', backend,
    schedulerId: backend === 'i247' ? '112233' : 'actual-task', observedAt: at, source: 'Controlled host readback', availability: 'observed', enabled: true,
    nextRunAt: '2026-11-17T17:01:00Z', ownerSession: 'supervisor-thread', recipients: { coordinator: 'coordinator-thread' }, acceptedRevision: 'rev',
    timing: declaration.timing, contents: declaration.contents };
  const project = (observations: readonly ScheduleObservation[] = [observation]) => scheduleInventory(s.config, { tick: declaration }, { core, bindings, observations, availability: 'observed' });
  return { config: s.config, core, bindings, declaration, observation, project };
}

it.each(['t3', 'i247'] as const)('uses the same desired/observed health projection for %s', backend => {
  const s = scenario(backend);
  expect(scheduleHealth(s.project(), now)).toMatchObject({ healthy: true, actNow: false, schedules: [{ status: 'active' }] });
  expect(renderScheduleHealth(scheduleHealth(s.project(), now), true)).toContain(`${backend}] active`);
  const cases: [Partial<ScheduleObservation>, string][] = [
    [{ availability: 'unavailable' }, 'unavailable'], [{ observedAt: '2026-11-16T17:00:00Z' }, 'stale'],
    [{ nextRunAt: '2026-11-17T16:59:00Z' }, 'overdue'], [{ nextRunAt: null }, 'unknown'],
    [{ lastAttempt: { at, result: 'failed' } }, 'failed'], [{ acceptedRevision: 'old' }, 'pending'],
    [{ recipients: { coordinator: 'obsolete-thread' } }, 'obsolete-recipient'],
    [{ timing: { kind: 'interval', intervalSeconds: 120 } }, 'pending'],
    [{ contents: backend === 't3' ? { kind: 'prompt', prompt: 'Unrequested replacement' }
      : { kind: 'sensors', sensors: ['other'], condition: 'changed' } }, 'pending'],
    [{ schedulerId: '' }, 'unknown'], [{ timing: null }, 'pending'], [{ contents: null }, 'pending'],
    [{ timing: { kind: 'once', at } }, 'pending'],
    [{ lastAttempt: { at: '2026-11-17T17:01:00Z', result: 'success' } }, 'unknown'],
    [{ completedAt: 'invalid observed timestamp' }, 'unknown'], [{ lastAttempt: { at, result: 'unknown' } }, 'unknown'],
  ];
  for (const [change, status] of cases) {
    const result = scheduleHealth(s.project([{ ...s.observation, ...change }]), now);
    expect(result, status).toMatchObject({ healthy: false, schedules: [{ status }] });
    expect(renderScheduleHealth(result)).toContain(`${backend}] ${status}`);
    expect(renderScheduleHealth(result, true)).toContain(`${backend}] ${status}`);
  }
  expect(scheduleHealth(s.project([]), now)).toMatchObject({ healthy: false, schedules: [{ status: 'missing' }] });
  expect(scheduleHealth(s.project([s.observation, { ...s.observation, schedulerId: 'duplicate' }]), now).schedules[0].status).toBe('duplicate');
});

it('preserves STOP and explicit one-shot obligations without reviving completed obligations', () => {
  const s = scenario('t3');
  s.core.stop = { active: true, source: 'OWNER STOP' };
  expect(scheduleHealth(s.project([{ ...s.observation, enabled: false }]), now).schedules[0].status).toBe('stopped');
  expect(scheduleHealth(s.project(), now).schedules[0].status).toBe('pending');
  s.declaration.timing = { kind: 'once', at: '2026-11-17T16:59:00Z' };
  s.core.pending = [{ id: 'return-obligation', source: 'Observed receipt', obligation: 'Return temporary resource' }];
  const outstanding = { ...s.observation, timing: s.declaration.timing, obligationId: 'return-obligation' };
  expect(scheduleHealth(s.project([outstanding]), now)).toMatchObject({ healthy: true, schedules: [{ expected: 'enabled', mandatory: true }] });
  s.core.resolutions = { 'return-obligation': { id: 'return-obligation', source: 'Observed receipt', obligation: 'Return temporary resource', disposition: 'observed-resolved', evidence: 'Actual return verified', at } };
  expect(scheduleHealth(s.project([{ ...outstanding, enabled: false }]), now).schedules[0].status).toBe('pending');
  s.core.pending = [];
  expect(scheduleHealth(s.project([{ ...outstanding, enabled: false }]), now)).toMatchObject({ healthy: true, schedules: [{ status: 'completed' }] });
});

it('does not call missing, foreign or disabled-without-observation facts healthy', () => {
  const s = scenario('i247');
  s.declaration.enabled = false;
  expect(scheduleHealth(s.project(), now).schedules[0].status).toBe('pending');
  expect(scheduleHealth(s.project([{ ...s.observation, enabled: false }]), now).schedules[0].status).toBe('disabled');
  expect(scheduleHealth(s.project([{ ...s.observation, installationId: 'foreign' }]), now).healthy).toBe(false);
});

it.each([
  ['unresolved-recipient', 't3'], ['unresolved-recipient', 'i247'], ['recovery-hold', 'i247'], ['unknown-clock', 'i247'],
] as const)('keeps %s unknown for %s through the owning health projection', (reason, backend) => {
  const s = scenario(backend);
  if (reason === 'unresolved-recipient') delete s.bindings.coordinator;
  if (reason === 'recovery-hold') s.core.recovery.hold = true;
  expect(scheduleHealth(s.project(), reason === 'unknown-clock' ? NaN : now)).toMatchObject({ healthy: false, schedules: [{ status: 'unknown' }] });
});


it('projects the existing owner notification route without fabricating an owner thread or observing credentials', () => {
  const s = scenario('i247');
  s.config.notifications = notificationsSchema.parse({ channels: { owner: {
    driver: 'telegram', tokenEnv: 'TOKEN_REFERENCE', chatIdEnv: 'CHAT_REFERENCE', events: ['schedule-digest'],
  } } });
  s.declaration.audience = ['owner'];
  const result = scheduleHealth(s.project([{ ...s.observation, recipients: { owner: 'owner' } }]), now);
  expect(result.healthy).toBe(true);
  expect(result.schedules[0].recipients).toMatchObject([{ role: 'owner', route: 'notification', threadId: null }]);
  expect(Object.hasOwn(s.config.topology.actors, 'owner')).toBe(false);
  const accepted = { ...s.observation, recipients: { owner: 'owner' }, acceptedRevision: result.schedules[0].expectedRevision };
  expect(scheduleHealth(s.project([accepted]), now).schedules[0].status).toBe('active');
  expect(scheduleHealth(s.project([{ ...accepted, acceptedRevision: null }]), now).schedules[0].status).toBe('pending');
  s.core.configuration.desired = null;
  expect(scheduleHealth(s.project([accepted]), now).schedules[0].status).toBe('active');
  expect(scheduleHealth(s.project([{ ...accepted, acceptedRevision: 'rev' }]), now).schedules[0].status).toBe('pending');
  expect(scheduleHealth(s.project([{ ...accepted, recipients: {} }]), now).schedules[0].status).toBe('obsolete-recipient');
});

it.each(['t3', 'i247'] as const)('distinguishes verified retirement from active duplicates and unresolved %s history without resolving obligations', backend => {
  const s = scenario(backend);
  s.core.pending = [{ id: 'external-loan', source: 'Actual outstanding loan', obligation: 'Return allocated capacity' }];
  const before = structuredClone(s.core);
  const retired = { ...s.observation, schedulerId: 'old-backend', enabled: false, source: 'Actual backend disabled readback' };
  const result = scheduleHealth(s.project([retired, s.observation]), now);
  expect(result).toMatchObject({ healthy: true, schedules: [{ status: 'active', observations: [retired, s.observation] }] });
  expect(scheduleHealth(s.project([{ ...retired, enabled: true }, s.observation]), now).schedules[0].status).toBe('duplicate');
  for (const unknown of [{ ...retired, availability: 'unavailable' as const }, { ...retired, enabled: null },
    { ...retired, observedAt: '2026-11-16T17:00:00Z' }]) {
    expect(scheduleHealth(s.project([unknown, s.observation]), now)).toMatchObject({ healthy: false, schedules: [{ status: 'unknown' }] });
  }
  expect(scheduleHealth(s.project([retired]), now).schedules[0].status).toBe('pending');
  expect(scheduleHealth(s.project([retired, { ...retired, schedulerId: 'earlier-retirement', observedAt: '2026-11-17T16:59:59Z' }]), now).schedules[0].status).toBe('pending');
  expect(s.core).toEqual(before);
});

it.each(['t3', 'i247'] as const)('keeps a rescheduled %s one-shot unconfirmed without discarding its completed history', backend => {
  const s = scenario(backend);
  const previousTiming = { kind: 'once' as const, at: '2026-11-17T16:00:00Z' };
  s.declaration.timing = { kind: 'once', at: '2026-11-18T16:00:00Z' };
  s.core.pending = [{ id: 'external-loan', source: 'Actual loan receipt', obligation: 'Return outstanding capacity' }];
  const previous: ScheduleObservation = { ...s.observation, enabled: false, timing: previousTiming,
    contents: backend === 't3' ? { kind: 'prompt', prompt: 'Previous reminder.' }
      : { kind: 'sensors', sensors: ['flow'], condition: 'threshold' },
    completedAt: previousTiming.at, lastAttempt: { at: previousTiming.at, result: 'success' },
    acceptedRevision: 'previous-revision', ownerSession: 'previous-owner', recipients: { coordinator: 'previous-recipient' } };
  delete s.bindings.supervisor; delete s.bindings.coordinator;
  const before = structuredClone(s.core);
  expect(scheduleHealth(s.project([previous]), now)).toMatchObject({ healthy: false,
    schedules: [{ expected: 'enabled', status: 'unknown', observations: [previous] }] });
  // The same occurrence stays discharged after config/session replacement; it must not run again.
  s.declaration.timing = previousTiming;
  expect(scheduleHealth(s.project([previous]), now)).toMatchObject({ healthy: true,
    schedules: [{ expected: 'completed', status: 'completed', observations: [previous] }] });
  expect(s.core).toEqual(before);
});

it('keeps both incident PIDs retired beyond the freshness window while checking an observed replacement', () => {
  const s = scenario('i247');
  const before = structuredClone(s.core);
  s.declaration.enabled = false;
  const retired = [
    { ...s.observation, schedulerId: '3955231', observedAt: '2026-11-17T22:25:48.458Z', enabled: false, nextRunAt: null },
    { ...s.observation, schedulerId: '4010851', observedAt: '2026-11-17T23:25:12.265Z', enabled: false, nextRunAt: null },
  ];
  const advanced = Date.parse('2026-11-18T00:25:12.265Z');
  for (const clock of [Date.parse(retired[1].observedAt) + 1000, advanced]) {
    expect(scheduleHealth(s.project(retired), clock)).toMatchObject({ healthy: true, actNow: false, unknown: 0,
      schedules: [{ status: 'disabled', observations: retired }] });
  }
  s.declaration.enabled = true;
  const replacement = { ...s.observation, schedulerId: '4020000', observedAt: new Date(advanced).toISOString(),
    nextRunAt: new Date(advanced + 60000).toISOString() };
  expect(scheduleHealth(s.project([...retired, replacement]), advanced)).toMatchObject({ healthy: true,
    schedules: [{ status: 'active', observations: [...retired, replacement] }] });
  for (const unresolved of [
    { ...retired[0], availability: 'unavailable' as const },
    { ...retired[0], observedAt: 'invalid clock' },
    { ...retired[0], observedAt: new Date(advanced + 1).toISOString() },
    { ...retired[0], enabled: true },
  ]) {
    expect(scheduleHealth(s.project([unresolved, retired[1], replacement]), advanced)).toMatchObject({ healthy: false,
      schedules: [{ status: 'unknown' }] });
  }
  expect(s.core).toEqual(before);
});

it('groups matching scheduler findings once in automatic prose while retaining raw facts and meaningful comparison', () => {
  const s = scenario('i247');
  const ids = ['schedule-health', 'flow', 'quotas', 'owner-digest'];
  const inventory = scheduleInventory(s.config, Object.fromEntries(ids.map(id => [id, s.declaration])), {
    core: s.core, bindings: s.bindings, availability: 'observed',
    observations: ids.map(scheduleId => ({ ...s.observation, scheduleId, nextRunAt: '2026-11-17T16:59:00Z' })),
  });
  inventory.schedules[3].observations.push({ ...s.observation, enabled: false, nextRunAt: null,
    schedulerId: 'retired-other', observedAt: '2026-11-16T17:00:00Z' });
  const health = scheduleHealth(inventory, now), before = structuredClone(health);
  const reason = 'Observed next run is overdue beyond the configured grace';
  expect(renderScheduleHealth(health, true)).toBe(`schedule-health, flow, quotas, owner-digest [i247] overdue: ${reason}`);
  expect(renderScheduleHealth(health).split('\n')).toHaveLength(4);
  expect(health).toEqual(before);
  const report = digestFixture().digest!;
  report.sensors = [{ ...report.sensors[0], id: 'schedule-health', data: health, actNow: true }];
  expect(compactDigest(report).split(reason)).toHaveLength(2);
  expect(compactDigest(report, true, 'en', 'UTC').split(reason)).toHaveLength(2);
  report.sensors[0].actNow = false;
  expect(compactDigest(report, true, 'en', 'UTC', {
    thresholds: { 'schedule-health': [{ path: 'unknown', above: 0 }] },
  })).toContain('unknown=0. No action required.');
  report.sensors[0].actNow = true;
  const comparison = scheduleComparison(report, undefined, now, 900000).data;
  expect(comparison.split(reason)).toHaveLength(5);
  report.observedAt = '2026-11-17T17:01:00Z';
  expect(scheduleComparison(report, undefined, now, 900000).data).toBe(comparison);
  inventory.schedules[3].observations[0].lastAttempt = { at, result: 'failed' };
  const changed = scheduleHealth(inventory, now);
  expect(renderScheduleHealth(changed, true).split('\n')).toHaveLength(2);
  report.sensors[0].data = changed;
  expect(scheduleComparison(report, undefined, now, 900000).data).not.toBe(comparison);
  for (const row of inventory.schedules) row.observations = [];
  expect(renderScheduleHealth(scheduleHealth(inventory, now), true)).toContain('missing: No actual scheduler receipt');
});
