import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { stringify } from 'yaml';
import { authorize } from '../../src/config/authorization.js';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig, withConfigSnapshot } from '../../src/config/config-file.js';
import { writeDesired } from '../../src/config/desired-config.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { operationalScenario } from '../fixtures/operational-config-fixture.js';
import { requireSessionPlacement, sessionBindingKey } from '../../src/config/state/bindings.js';

function consumer() {
  const s = operationalScenario();
  s.config.id = 'consumer'; s.config.root = join(s.temp.path, 'project'); mkdirSync(s.config.root);
  s.config.context = {}; delete s.config.operational; delete s.config.supervisor; delete s.config.deliveryAuthority;
  for (const role of Object.values(s.config.roles)) role.context = [];
  writeFileSync(s.file, stringify(s.config));
  const run = (...args: string[]) => {
    let output = '';
    runCli([...args, '--config', s.file, '--format', 'json'], text => { output += text; });
    return JSON.parse(output);
  };
  const operator = ['--role', 'coordinator', '--session', 'observed-operator'];
  const mutate = (...args: string[]) => run('state', ...args, ...operator);
  expect(run('state', 'status').operational.status).toBe('unknown');
  expect(() => run('state', 'status', '--project', 'other')).toThrow('identity mismatch');
  expect(() => mutate('initialize')).toThrow('acknowledge-unknown:consumer');
  mutate('initialize', '--value', 'acknowledge-unknown:consumer');
  const store = coreStore(loadConfig(s.file));
  expect(mutate('initialize', '--value', 'acknowledge-unknown:consumer').initialized).toBe(false);
  mutate('bind', '--key', 'coordinator', '--value', 'actual-consumer-thread', '--text', 'Observed T3 readback');
  expect(run('state', 'status').bindings).toContainEqual(expect.objectContaining({ key: 'coordinator', threadId: 'actual-consumer-thread', provenance: 'runtime-registered', liveness: 'unknown' }));
  return { s, run, operator, mutate, store };
}
type Consumer = ReturnType<typeof consumer>;

function verifyDesired({ s, run, operator }: Consumer) {
  withConfigSnapshot(() => {
    const before = loadConfig(s.file);
    writeDesired(s.file, 'ci.runners', 2, false);
    expect(loadConfig(s.file).ci.runners).toBe(before.ci.runners);
  });
  expect(loadConfig(s.file).ci.runners).toBe(2);
  expect(run('config', 'status').consumers.every((row: { status: string }) => row.status === 'unknown')).toBe(true);
  expect(run('config', 'apply', '--key', 'ci.runners', ...operator)).toMatchObject({ applicationStatus: 'ready-for-next-invocation', restartRequired: false });
  expect(run('config', 'status').consumers[0].status).toBe('accepted');
  expect(run('config', 'apply', '--key', 'scheduling.alias', ...operator)).toMatchObject({ applicationStatus: 'pending', restartRequired: true });
  expect(run('config', 'apply', '--key', 'profiles.default.model', ...operator)).toMatchObject({ applicationStatus: 'unknown', sessionReplacementRequired: true });
  expect(run('config', 'apply', '--key', 'invented.setting', ...operator).applicationStatus).toBe('unknown');
  for (const key of ['id', 'state.directory']) expect(run('config', 'apply', '--key', key, ...operator)).toMatchObject({ migrationRequired: true, applicationStatus: 'pending' });

 }

function verifyStoppedBoundary({ s, mutate, store }: Consumer) {
  const source = join(s.temp.path, 'observed.json');
  writeFileSync(source, JSON.stringify({ schemaVersion: 1, project: 'consumer', source: 'OWNER and Guard records', observedAt: new Date().toISOString(),
    stop: { active: true, source: 'OWNER STOP' }, pending: [{ id: 'loan', source: 'Guard', obligation: 'return' }] }));
  mutate('import', '--value', source, '--apply');
  mutate('guard', '--key', 'scheduler', '--value', String(process.pid), '--text', 'Observed controlled process');
  expect(() => mutate('reset', '--key', 'all', '--value', 'destroy:consumer:all', '--apply')).toThrow('Active writer');
  const guard = vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('absent'), { code: 'ESRCH' }); });
  onTestFinished(() => guard.mockRestore());
  expect(() => mutate('reset', '--key', 'all', '--value', 'destroy:consumer:all', '--apply')).toThrow('obligations');
  mutate('reconcile', '--key', 'loan', '--value', 'handed-off', '--text', 'Accepted new owner handoff receipt');
  mutate('reconcile', '--value', 'external-obligations-reconciled', '--text', 'Observed external obligations at stopped boundary');
  const unknown = join(store.directory, 'unknown.txt'); writeFileSync(unknown, 'preserve');
  expect(mutate('clean').selected).toEqual([]);
  mutate('clean', '--apply'); expect(readFileSync(unknown, 'utf8')).toBe('preserve');
  expect(() => mutate('reset', '--key', 'all', '--value', 'destroy:consumer:all', '--apply')).toThrow('inventory');
  rmSync(unknown);
 }

function verifyRecovery({ s, run, mutate, store }: Consumer) {
  expect(mutate('reset', '--key', 'all')).toMatchObject({ applied: false, stop: { active: true }, pending: [] });
  const desired = readFileSync(s.file, 'utf8');
  const reset = mutate('reset', '--key', 'all', '--value', 'destroy:consumer:all', '--apply');
  expect(readFileSync(s.file, 'utf8')).toBe(desired);
  expect(store.read()).toMatchObject({ lifecycle: 'uninitialized', bindings: {}, stop: { active: true } });
  expect(run('state', 'restore', '--value', reset.snapshot)).toMatchObject({ applied: false, files: ['state.json'] });
  mutate('restore', '--value', reset.snapshot, '--apply');
  expect(store.read()?.bindings.coordinator.status).toBe('stale');
  expect(run('config', 'status').consumers[0].status).toBe('unknown');
  expect(run('state', 'status').operational).toMatchObject({ recovery: { hold: true, status: 'unknown' }, stop: { active: true } });
  mutate('resume', '--value', 'owner-resume:consumer', '--text', 'Explicit OWNER resume after reviewed recovery');
  expect(store.read()?.stop?.active).toBe(false);
}

it('runs an independent consumer configuration through desired changes, adoption, stopped reset and snapshot recovery', () => {
  const scenario = consumer();
  verifyDesired(scenario);
  verifyStoppedBoundary(scenario);
  verifyRecovery(scenario);
});

it('adopts finite budget changes on the next invocation and permits desired repair while core observations are unavailable', () => {
  const { s, run, operator, store } = consumer();
  run('config', 'set', '--key', 'state.maxAreaBytes', '--value', '1', ...operator);
  expect(loadConfig(s.file).state.maxAreaBytes).toBe(1);
  expect(run('config', 'status')).toMatchObject({ stateStatus: expect.stringContaining('unavailable'), consumers: expect.arrayContaining([expect.objectContaining({ status: 'unknown' })]) });
  const original = readFileSync(join(store.directory, 'state.json'), 'utf8');
  run('config', 'set', '--key', 'state.maxAreaBytes', '--value', '100000', ...operator);
  expect(readFileSync(join(store.directory, 'state.json'), 'utf8')).toBe(original);
  expect(loadConfig(s.file).state.maxAreaBytes).toBe(100000);
  expect(run('config', 'apply', '--key', 'state.maxAreaBytes', ...operator)).toMatchObject({ applicationStatus: 'ready-for-next-invocation', restartRequired: false });
  for (const key of ['state', 'state.directory']) expect(() => run('config', 'set', '--key', key, '--value', '{}', ...operator)).toThrow('migration');
});

it('keeps runtime routing separate from GitHub authority and preserves the legacy variable-writer capability', () => {
  const { s, run } = consumer();
  s.config.roles.maintenance = { ...s.config.roles.implementer, permissions: ['config.operational'] };
  s.config.topology.roles = { ...s.config.topology.roles, maintenance: { placement: 'standalone' } };
  writeFileSync(s.file, stringify(s.config));
  const operator = ['--role', 'maintenance', '--session', 'actual-restricted-thread'];
  run('state', 'bind', '--key', 'delivery-authority', '--value', 'actual-restricted-thread', '--text', 'Observed fixture thread', ...operator);
  const selected = loadConfig(s.file);
  expect(() => authorize(selected, { role: 'maintenance', sessionId: 'actual-restricted-thread' }, 'github.update')).toThrow('Forbidden');
  const before = readFileSync(s.file, 'utf8');
  expect(() => run('state', 'migrate', '--apply', '--key', 'adopt-runtime-bindings', '--value', 'remove-legacy-bindings', ...operator)).toThrow('Forbidden: github.update');
  expect(readFileSync(s.file, 'utf8')).toBe(before);
});

it('transports actual delegate receipts through flags and typed JSON requests without changing caller identity or STOP', () => {
  const { s, run, mutate, operator, store } = consumer();
  s.config.topology = { coordinator: 'coordinator', entrypoint: 'supervisor', roles: Object.fromEntries(Object.keys(s.config.roles).map(role => [role, {
    placement: role === 'implementer' ? 'delegate' : 'standalone', ...(role === 'implementer' ? { parent: 'coordinator' } : {}),
    coordinating: role === 'coordinator', entrypoint: role === 'supervisor',
  }])) };
  writeFileSync(s.file, stringify(s.config));
  mutate('bind', '--key', 'coordinator', '--value', 'parent-thread', '--text', 'Observed parent host receipt');
  store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; state!.pending = [{ id: 'loan', source: 'Guard', obligation: 'return' }]; save(state!); });
  const before = store.read();
  const placement = { kind: 'delegate', role: 'implementer', parentRole: 'coordinator', parentThreadId: 'parent-thread', task: '749' };
  const first = sessionBindingKey('implementer', 'worker-a', '749');
  expect(mutate('bind', '--key', first, '--value', 'worker-a', '--text', 'Actual T3 delegate receipt A', '--placement', JSON.stringify(placement)))
    .toMatchObject({ key: first, registered: { threadId: 'worker-a', source: 'Actual T3 delegate receipt A', placement } });
  const second = sessionBindingKey('implementer', 'worker-b', '749');
  const request = join(s.temp.path, 'receipt.json');
  writeFileSync(request, JSON.stringify({ command: 'bind', key: second, value: 'worker-b', text: 'Actual T3 delegate receipt B', placement }));
  expect(run('state', '--input', request, ...operator)).toMatchObject({ key: second, registered: { placement } });
  const config = loadConfig(s.file);
  expect(requireSessionPlacement(config, { role: 'implementer', sessionId: 'worker-b' }, '749')?.placement).toEqual(placement);
  expect(store.read()).toMatchObject({ stop: before!.stop, pending: before!.pending, recovery: before!.recovery, guards: before!.guards });
  expect(store.read()?.bindings).not.toHaveProperty('implementer');
  expect(() => authorize(config, { role: 'implementer', sessionId: 'worker-b' }, 'config.operational')).toThrow('Forbidden');
  writeFileSync(request, JSON.stringify({ command: 'bind', key: second, value: 'worker-b', text: 'Forged identity', placement, role: 'coordinator' }));
  expect(() => run('state', '--input', request, ...operator)).toThrow('Input cannot select trusted role/session');
});
