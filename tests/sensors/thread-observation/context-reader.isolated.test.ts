import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { sensorConfigSchema } from '../../../src/config/sensor-config.js';
import { sense, renderSense } from '../../../src/sensors/sense.js';
import { readRoleContextBudget } from '../../../src/sensors/thread-observation/role-budget.js';
import { readContextSnapshot } from '../../../src/sensors/thread-observation/context-reader.js';
import { mockMetadata } from '../../fixtures/runtime/thread-metadata.js';
import { snapshot } from './fixtures.js';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

function database(path: string) {
  const db = new DatabaseSync(path);
  const prefix = 'orchestration_v2_projection_';
  db.exec(`CREATE TABLE ${prefix}threads(thread_id TEXT,active_provider_thread_id TEXT);
    CREATE TABLE ${prefix}provider_threads(provider_thread_id TEXT,thread_id TEXT,provider TEXT,payload_json TEXT);
    CREATE TABLE ${prefix}provider_turns(provider_turn_id TEXT,thread_id TEXT,provider_thread_id TEXT,node_id TEXT,run_attempt_id TEXT,payload_json TEXT);
    CREATE TABLE ${prefix}run_attempts(attempt_id TEXT,thread_id TEXT,run_id TEXT,root_node_id TEXT,provider_thread_id TEXT,payload_json TEXT);
    CREATE TABLE ${prefix}runs(run_id TEXT,thread_id TEXT,provider_thread_id TEXT);`);
  db.prepare(`INSERT INTO ${prefix}threads VALUES (?,?)`).run('thread-A', 'provider-A');
  db.prepare(`INSERT INTO ${prefix}provider_threads VALUES (?,?,?,?)`).run('provider-A', 'thread-A', 'test-provider', JSON.stringify({ nativeThreadRef: { nativeId: 'native-A' } }));
  db.prepare(`INSERT INTO ${prefix}run_attempts VALUES (?,?,?,?,?,?)`).run('attempt-A', 'thread-A', 'run-A', 'root-A', 'provider-A', JSON.stringify({ nativeThreadId: 'native-A' }));
  db.prepare(`INSERT INTO ${prefix}runs VALUES (?,?,?)`).run('run-A', 'thread-A', 'provider-A');
  const payload = { id: 'turn-A', providerThreadId: 'provider-A', nodeId: 'root-A', runAttemptId: 'attempt-A',
    nativeTurnRef: { driver: 'test-provider', nativeId: 'native-turn-A', strength: 'strong' },
    tokenUsage: { usedTokens: 80, maxTokens: 100, updatedAt: '2030-01-01T11:59:50Z' }, total: { totalTokens: 999999 } };
  db.prepare(`INSERT INTO ${prefix}provider_turns VALUES (?,?,?,?,?,?)`).run('turn-A', 'thread-A', 'provider-A', 'root-A', 'attempt-A', JSON.stringify(payload));
  return { db, payload, prefix };
}

it('reads actual readonly SQLite through configured production acquisition with exact native/root/run provenance', async () => {
  const setup = stateInstallation(), path = join(setup.temp.path, 'context.sqlite');
  const fixture = database(path); fixture.db.close();
  const before = readFileSync(path);
  vi.useFakeTimers().setSystemTime(new Date('2030-01-01T12:00:00Z'));
  mockMetadata(execFile, () => JSON.stringify({ thread: snapshot().runtime!.thread }));
  const role = 'coordinator', audience = setup.config.topology.entrypoint;
  setup.config.scheduling = { command: ['/controlled-cli'], threads: { [role]: 'thread-A' }, schedules: {}, alias: '[test]' };
  setup.config.sensors = { 'thread-observation': sensorConfigSchema.parse({ audience: [role, audience],
    threadObservation: { freshnessMs: 60000, contextSourcePath: path } }) };
  const report = await sense(setup.config, setup.config.id, 'thread-observation', audience);
  expect(report.sensors[0].data).toMatchObject({ observation: { context: {
    fidelity: 'observed', freshness: 'fresh-by-age', usedTokens: 80, maxTokens: 100, remaining: 20, fillRatio: 0.8,
    provider: 'test-provider', activeProviderThreadId: 'provider-A', nativeThreadId: 'native-A',
    providerTurnId: 'turn-A', nativeTurnId: 'native-turn-A', attemptId: 'attempt-A', rootNodeId: 'root-A', runId: 'run-A',
    observedAt: '2030-01-01T11:59:50Z' }, queue: { visibleQueuedCount: null } } });
  expect(renderSense(report)).toContain('no postcompaction guarantee');
  expect(readFileSync(path)).toEqual(before);
  mockMetadata(execFile, () => { throw new Error('private CLI stderr'); });
  const partial = await sense(setup.config, setup.config.id, 'thread-observation', audience);
  expect(partial.sensors[0].data).toMatchObject({ observation: { acquisition: 'context-only',
    context: { fidelity: 'observed', usedTokens: 80 }, queue: { runtime: null } } });
});

it('resolves replacement identity on every read and requires an existing owning run', () => {
  const setup = stateInstallation(), path = join(setup.temp.path, 'context.sqlite');
  const { db, prefix } = database(path);
  expect(readContextSnapshot(path, 'thread-A').context!.turns).toHaveLength(1);
  db.exec(`DELETE FROM ${prefix}runs`);
  expect(readContextSnapshot(path, 'thread-A').context!.turns).toEqual([]);
  db.exec(`UPDATE ${prefix}threads SET active_provider_thread_id='replacement'`);
  expect(readContextSnapshot(path, 'thread-A').context).toBeNull();
  db.close();
});

it('fails closed on incompatible schema and inaccessible caller paths', () => {
  const setup = stateInstallation(), path = join(setup.temp.path, 'context.sqlite');
  const db = new DatabaseSync(path); db.exec('CREATE TABLE unrelated(value TEXT)'); db.close();
  expect(readContextSnapshot(path, 'thread-A').context).toBeNull();
  expect(readContextSnapshot(join(setup.temp.path, 'missing.sqlite'), 'thread-A').context).toBeNull();
});


it('reserves context only from fresh verified occupancy and reports a reason when the snapshot is stale or unknown', () => {
  const setup = stateInstallation(), path = join(setup.temp.path, 'context.sqlite');
  database(path).db.close();
  vi.useFakeTimers().setSystemTime(new Date('2030-01-01T12:00:00Z'));
  const budget = { workTokens: 15, reserveTokens: 6, freshMs: 10_000 };
  expect(readRoleContextBudget('supervisor', 'thread-A', budget, path)).toMatchObject({
    observedAt: '2030-01-01T11:59:50Z', remaining: 20, freshness: 'fresh-by-age', pause: true,
  });
  expect(readRoleContextBudget('supervisor', 'thread-A', { ...budget, reserveTokens: 5 }, path)).toMatchObject({ pause: false });
  vi.setSystemTime(new Date('2030-01-01T12:00:01Z'));
  expect(readRoleContextBudget('supervisor', 'thread-A', budget, path)).toMatchObject({
    freshness: 'stale', ageMs: 11_000, reason: 'Provider context snapshot exceeded the freshness limit', pause: false,
  });
  vi.stubEnv('T3CODE_HOME', undefined);
  expect(readRoleContextBudget('coordinator', 'unbound-thread', budget)).toMatchObject({ freshness: 'unknown', pause: false });
  const unavailable = readRoleContextBudget('coordinator', 'unbound-thread', budget, path);
  expect(unavailable).toMatchObject({ freshness: 'unknown', remaining: null, pause: false });
  expect(unavailable.reason).toContain('identity uncertain');
});
