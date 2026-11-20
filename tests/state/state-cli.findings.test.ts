import { retainThreadObservations } from '../../src/sensors/thread-observation/retention.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { z } from 'zod';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi, onTestFinished } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { changeLocalFinding, localInventory } from '../../src/findings/local-service.js';
import { localRecords } from '../../src/findings/local-store.js';
import { resetReceipt, stoppedInstallation, initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';

function scenario() {
  const s = stoppedInstallation();
  s.config.githubReadiness!.testFixture = true;
  writeFileSync(s.file, JSON.stringify(s.config));
  const finding = changeLocalFinding(s.config, { operation: 'create', class: 'race', title: 'Lost update', role: 'coordinator', session: 'actual' }, 'Observed failure', Date.now());
  const observation = changeLocalFinding(s.config, { operation: 'observe', 'finding-ids': finding.id, role: 'coordinator', session: 'actual' }, 'Unclassified evidence', Date.now());
  const run = (command: string, ...flags: string[]): unknown => {
    let output = '';
    runSynchronousCli(['state', command, '--config', s.file, '--role', 'coordinator', '--session', 'actual', '--format', 'json', ...flags], text => { output += text; });
    return JSON.parse(output);
  };
  return { ...s, finding, observation, run };
}

it('checks both registered schemas and preserves unresolved findings, observations and STOP during cleanup', () => {
  const s = scenario(), before = s.store.read();
  const check = s.run('check');
  expect(check).toHaveProperty('valid', true);
  expect(check).toHaveProperty('bytes.findings', expect.any(Number));
  expect(check).toHaveProperty('bytes.observations', expect.any(Number));
  expect(s.run('clean', '--apply')).toHaveProperty('removed', []);
  expect(localRecords(s.config)).toMatchObject({ findings: [s.finding], observations: [s.observation] });
  expect(s.store.read()).toEqual(before);
  writeFileSync(join(s.store.directory, 'observations', `${s.observation.id}.json`), '{}');
  expect(s.run('status')).toHaveProperty('violations', expect.arrayContaining([`malformed: observations/${s.observation.id}.json`]));
});

it('preserves entity contents in explicit reset snapshots and restores them through the existing CLI', () => {
  const s = scenario();
  const { snapshot } = resetReceipt.parse(s.run('reset', '--key', 'all', '--value', 'destroy:consumer:all', '--apply'));
  expect(s.run('restore', '--value', snapshot)).toHaveProperty('files', expect.arrayContaining([`findings/${s.finding.id}.json`]));
  expect(s.run('restore', '--value', snapshot, '--apply')).toHaveProperty('restored', 'core');
  expect(localRecords(s.config)).toMatchObject({ findings: [s.finding], observations: [s.observation] });
  expect(s.store.read()?.stop).toEqual({ active: true, source: 'OWNER STOP' });
});

it('relocates the registered entity areas with the existing stopped-installation contract', () => {
  const s = scenario(), target = join(s.temp.path, 'relocated');
  expect(s.run('relocate', '--value', target, '--text', 'move:consumer', '--apply')).toMatchObject({ applied: true, directory: target });
  expect(s.run('check')).toHaveProperty('valid', true);
  expect(JSON.parse(readFileSync(join(target, 'findings', `${s.finding.id}.json`), 'utf8'))).toEqual(s.finding);
  expect(JSON.parse(readFileSync(join(target, 'observations', `${s.observation.id}.json`), 'utf8'))).toEqual(s.observation);
});

it('recognizes actual retained thread data alongside canonical findings without changing STOP or pending obligations', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T00:00:00.000Z'));
  onTestFinished(() => { vi.useRealTimers(); });
  const s = initializedInstallation(), now = Date.now();
  s.config.githubReadiness!.testFixture = true;
  s.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ threadObservation: { freshnessMs: 60000 } }) };
  writeFileSync(s.file, JSON.stringify(s.config));
  s.store.update((state, save) => {
    state!.recovery.hold = false;
    state!.pending = [{ id: 'pending', source: 'current owner', obligation: 'Preserve active work' }]; save(state!);
  });
  const finding = changeLocalFinding(s.config, { operation: 'create', class: 'race', title: 'Failure', role: 'coordinator', session: 'actual' }, 'Actual evidence', now);
  const observation = changeLocalFinding(s.config, { operation: 'observe', 'finding-ids': finding.id, role: 'coordinator', session: 'actual' }, 'Linked source evidence', now);
  const core = s.store.read();
  const report = { version: 1, kind: 'sense', project: s.config.id, observedAt: new Date(now).toISOString(), sensors: [{
    id: 'thread-observation', status: 'observed', audience: [], schema: z.toJSONSchema(builtinSensors['thread-observation'].schema), actNow: false, thresholds: [],
    data: { subjects: [{ key: 'controlled-current-thread', source: 'controlled observation boundary' }] },
  }] };
  const path = retainThreadObservations(s.config, report)!;
  const original = readFileSync(path, 'utf8');
  expect(s.store.read()).toEqual(core);
  expect(localInventory(s.config, now)).toMatchObject({ status: 'observed', counts: { total: 1, unresolved: 1, recentObservations: 0, unknownObservationTimes: 1 } });
  let output = '';
  await runCli(['state', 'status', '--config', s.file, '--format', 'json'], text => { output += text; });
  const health: unknown = JSON.parse(output);
  expect(health).toHaveProperty('valid', true);
  expect(health).toHaveProperty('files', expect.arrayContaining([expect.objectContaining({ path: 'thread-observation/latest.json', kind: 'thread-observation', eligible: false })]));
  expect(health).toHaveProperty('files', expect.arrayContaining([expect.objectContaining({ path: `findings/${finding.id}.json`, kind: 'findings', eligible: false })]));
  expect(health).toHaveProperty('files', expect.arrayContaining([expect.objectContaining({ path: `observations/${observation.id}.json`, kind: 'observations', eligible: false })]));
  const maxBytes = s.config.state.maxBytes;
  s.config.state.maxBytes = localInventory(s.config, now).health!.totalBytes + 1;
  expect(() => changeLocalFinding(s.config, { operation: 'occurrence', id: finding.id, role: 'coordinator', session: 'actual' }, 'x'.repeat(4000), now)).toThrow('byte budget');
  expect(readFileSync(path, 'utf8')).toBe(original);
  s.config.state.maxBytes = maxBytes;
  s.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  expect(retainThreadObservations(s.config, report)).toBeUndefined();
  expect(readFileSync(path, 'utf8')).toBe(original);
  expect(s.store.read()).toMatchObject({ stop: { active: true, source: 'OWNER STOP' }, pending: core!.pending });
  s.store.update((state, save) => { state!.restoration = { source: 'snapshot', files: [`findings/${finding.id}.json`] }; save(state!); });
  const inventory = localInventory(s.config, now);
  expect(inventory).toMatchObject({ status: 'unknown', counts: null });
  expect(inventory.reason).toContain('maintenance pending');
});
