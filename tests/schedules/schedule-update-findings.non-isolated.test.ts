import { scheduleRunner } from '../../src/schedules/schedule-run.js';
import { scheduleLoopReporter } from '../../src/schedules/schedule-loop-observation.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { bindScheduleObservation } from '../../src/schedules/schedule-observations.js';
import { observeUpdateSchedules } from '../../src/schedules/schedule-update-observation.js';
import { renderUpdateFindings, scheduleUpdateFindings } from '../../src/schedules/schedule-update-findings.js';
import { effectiveScheduleRevision } from '../../src/schedules/schedule-revision.js';
import type { ScheduleObservation } from '../../src/config/state/schema.js';

const oldSha = 'a'.repeat(40), newSha = 'b'.repeat(40);
const passAt = '2026-12-15T12:12:00Z';
const now = Date.parse(passAt);
afterEach(() => vi.useRealTimers());

function externalSchedules() {
  vi.setSystemTime(now);
  const s = scheduleInstallation(), root = join(s.temp.path, 'runtime');
  const release = join(root, 'release-a'), stable = join(root, 'bin/i247'), pinned = join(release, 'bin/i247');
  mkdirSync(join(release, 'dist'), { recursive: true });
  writeFileSync(join(release, 'dist/release.json'), JSON.stringify({ sha: oldSha }));
  const ids = ['stable', 'pinned', 'unknown', 'successful'];
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: Object.fromEntries(ids.map(id => [id, {
    backend: 't3', owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 },
    contents: { kind: 'prompt', prompt: 'Observe actual state' },
  }])) });
  writeFileSync(s.file, stringify(s.config));
  registerBinding(s.config, 'coordinator', 'thread-coordinator', 'Controlled actual binding');
  registerBinding(s.config, 'supervisor', 'thread-supervisor', 'Controlled actual binding');
  const bind = (id: string, invocation?: ScheduleObservation['invocation'], accepted = 'historical-settings', overrides: Partial<ScheduleObservation> = {}) => {
    const declaration = s.config.scheduling!.schedules[id];
    bindScheduleObservation(s.config, { role: 'coordinator', sessionId: 'thread-coordinator' }, {
      installationId: s.store.read()!.installation.id, scheduleId: id, backend: 't3', schedulerId: 'host-' + id,
      invocation, observedAt: passAt, source: 'Controlled backend readback', availability: 'observed', enabled: true,
      nextRunAt: '2026-12-15T12:13:00Z', ownerSession: 'thread-coordinator', recipients: { supervisor: 'thread-supervisor' }, acceptedRevision: accepted,
      timing: declaration.timing, contents: declaration.contents, lastAttempt: { at: passAt, result: 'success' }, ...overrides,
    }, now);
  };
  return { ...s, root, stable, pinned, bind };
}

it('reports stable, pinned, unconfirmed and verified external invocations from observed schedule receipts', () => {
  const s = externalSchedules();
  s.bind('stable', { launcher: s.stable, lastAttemptSha: oldSha },
    effectiveScheduleRevision(s.config, s.config.scheduling!.schedules.stable));
  s.bind('pinned', { launcher: s.pinned, lastAttemptSha: oldSha });
  s.bind('successful', { launcher: s.stable, lastAttemptSha: oldSha });
  s.bind('stable', { launcher: s.stable }, 'historical-settings', {
    schedulerId: 'older-host', observedAt: passAt, enabled: false, nextRunAt: null,
    lastAttempt: { at: '2026-12-15T12:10:00Z', result: 'failed' },
  });
  s.bind('unknown', undefined, 'historical-settings', { lastAttempt: undefined });
  const before = observeUpdateSchedules(s.file);
  s.bind('successful', { launcher: s.stable, lastAttemptSha: newSha },
    effectiveScheduleRevision(s.config, s.config.scheduling!.schedules.successful));
  const summary = scheduleUpdateFindings(before, observeUpdateSchedules(s.file), s.root, newSha);
  expect(summary.findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ component: 'Schedule stable (t3)', state: 'pending', next: asymmetric.stringContaining('next invocation') }),
    expect.objectContaining({ component: 'Schedule pinned (t3)', state: 'action', next: asymmetric.stringContaining('stable launcher') }),
    expect.objectContaining({ component: 'Schedule unknown (t3)', state: 'unavailable' }),
    expect.objectContaining({ component: 'Schedule successful (t3)', state: 'healthy', evidence: asymmetric.stringContaining(newSha) }),
    expect.objectContaining({ component: 'Schedule successful settings', state: 'healthy', evidence: asymmetric.stringContaining('Observed active settings changed') }),
  ]));
  const lines = renderUpdateFindings(summary).join('\n');
  expect(lines).toContain('stable (t3) · last recorded pass success');
  expect(lines).toContain('Perform authorized follow-up');
});

it('preserves historical passes without confirming disabled, stale or ambiguous timers on the new SHA', () => {
  const s = externalSchedules();
  const invocation = { launcher: s.stable, lastAttemptSha: newSha };
  const selected = (id: string) => effectiveScheduleRevision(s.config, s.config.scheduling!.schedules[id]);
  s.bind('stable', invocation, selected('stable'), { enabled: false, nextRunAt: null });
  const older = '2026-12-01T12:12:00Z';
  s.bind('pinned', invocation, selected('pinned'), { observedAt: older, lastAttempt: { at: older, result: 'success' } });
  s.bind('successful', invocation, selected('successful'));
  s.bind('successful', invocation, selected('successful'), { schedulerId: 'second-enabled-host' });
  const observed = observeUpdateSchedules(s.file);
  const { findings } = scheduleUpdateFindings(observed, observed, s.root, newSha);
  expect(findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ component: 'Schedule stable (t3)', state: 'unavailable' }),
    expect.objectContaining({ component: 'Schedule pinned (t3)', state: 'unavailable', evidence: asymmetric.stringContaining('stale') }),
    expect.objectContaining({ component: 'Schedule successful (t3)', state: 'unavailable', evidence: asymmetric.stringContaining('Multiple actually active') }),
  ]));
  expect(observed).toMatchObject({ schedules: [{ id: 'stable', lastAttempt: { at: passAt, result: 'success' } },
    { id: 'pinned', lastAttempt: { at: older, result: 'success' } }, { id: 'unknown' },
    { id: 'successful', lastAttempt: { at: passAt, result: 'success' } }] });
});

it('reports the observed settings transition alongside a different selected revision', () => {
  const s = externalSchedules();
  s.bind('stable', { launcher: s.stable }, 'revision-a');
  const before = observeUpdateSchedules(s.file);
  s.bind('stable', { launcher: s.stable }, 'revision-b');
  const selected = effectiveScheduleRevision(s.config, s.config.scheduling!.schedules.stable);
  const result = scheduleUpdateFindings(before, observeUpdateSchedules(s.file), s.root, newSha);
  const finding = result.findings.find(row => row.component === 'Schedule stable settings');
  expect(finding?.state).toBe('pending');
  expect(finding?.evidence).toContain('Observed active settings changed from revision-a to revision-b.');
  expect(finding?.evidence).toContain(`Observed settings revision revision-b differs from selected settings ${selected}.`);
});

it('preserves separate unavailable evidence when the selected configuration cannot be observed', () => {
  const s = externalSchedules(), before = observeUpdateSchedules(s.file);
  const after = observeUpdateSchedules(undefined);
  const summary = scheduleUpdateFindings(before, after, s.root, newSha);
  expect(renderUpdateFindings(summary).join('\n')).toContain('unavailable · Schedules · No configuration selected');
  expect(renderUpdateFindings(scheduleUpdateFindings(after, before, s.root, newSha))[0]).toContain('Before activation · schedules unavailable');
  delete s.config.scheduling;
  writeFileSync(s.file, stringify(s.config));
  const empty = observeUpdateSchedules(s.file);
  expect(renderUpdateFindings(scheduleUpdateFindings(empty, empty, s.root, newSha))).toEqual([
    'Before activation · 0 enabled schedules', 'Post-update findings',
  ]);
});

it('resolves stale, pending and successful loop observations independently of external invocations', () => {
  const s = externalSchedules();
  const { config, root } = s;
  config.scheduling!.schedules.loop = schedulingSchema.parse({
    command: ['t3'], schedules: { loop: {
      backend: 'i247', owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 },
      contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' },
    } },
  }).schedules.loop;
  writeFileSync(s.file, stringify(config));
  const snapshot = () => observeUpdateSchedules(s.file);
  const before = snapshot();
  const report = (previous = before) => scheduleUpdateFindings(previous, snapshot(), root, newSha);
  const currentLoop = () => report().findings.find(row => row.component === 'i247 schedule loop');
  expect(currentLoop()).toMatchObject({ state: 'action', next: asymmetric.stringContaining('Start the existing scheduler') });
  const runner = scheduleRunner(config, config.id, false, {}, true);
  try {
    expect(currentLoop()).toMatchObject({ state: 'unavailable', next: asymmetric.stringContaining('restart it once') });
    const old = scheduleLoopReporter(config, { root, sha: oldSha }, true)!;
    expect(currentLoop()).toMatchObject({ state: 'pending', next: asymmetric.stringContaining('replacement after the next tick') });
    expect(renderUpdateFindings(report(snapshot())).join('\n')).toContain(`running SHA ${oldSha}`);
    old.close();

    const pinned = scheduleLoopReporter(config, { root, sha: oldSha }, false)!;
    expect(currentLoop()).toMatchObject({ state: 'action', next: asymmetric.stringContaining('Restart the existing loop') });
    pinned.close();

    const replacement = scheduleLoopReporter(config, { root, sha: newSha }, true)!;
    expect(currentLoop()).toMatchObject({ state: 'pending', next: asymmetric.stringContaining('successful pass') });
    replacement.failed(new Error('temporary pass error'));
    expect(currentLoop()?.evidence).toContain('temporary pass error');
    replacement.succeeded();
    expect(currentLoop()).toMatchObject({ state: 'healthy', evidence: asymmetric.stringContaining('first successful pass') });
    replacement.close();
    const unknown = scheduleLoopReporter(config, undefined, false)!;
    expect(renderUpdateFindings(report(snapshot())).join('\n')).toContain('running SHA unknown');
    unknown.close();
  } finally { runner.release(); }
});
