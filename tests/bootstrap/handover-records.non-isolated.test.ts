import { githubBodySchema, readGithubInput } from '../fixtures/input/github-request.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { localHandovers } from '../../src/state/local-handovers.js';
import { join } from 'node:path';
import { coreStore } from '../../src/config/state/core-store.js';
import { runCli } from '../../src/cli/cli.js';
import { expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { latestHandovers, recordHandover, type HandoverRecord } from '../../src/bootstrap/handover-records.js';
import * as process from '../../src/github/github-process.js';
import * as observation from '../../src/pr/pr-observation.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('supports a fake store and retains the latest record for every role', () => {
  const records: HandoverRecord[] = [];
  const driver = { read: () => records, append: (record: HandoverRecord) => { records.push(record); } };
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
  try {
    recordHandover(driver, 'supervisor', 'old', 'Facts; questions; next triggers');
    recordHandover(driver, 'reviewer', 'review', 'Review in flight');
    const result = recordHandover(driver, 'supervisor', 'new', 'Updated decisions');
    expect(result.record.recordedAt).toBe('2026-11-14T12:00:00.000Z');
    expect(latestHandovers(driver).map(record => record.session)).toEqual(['old', 'review', 'new']);
    expect(() => recordHandover(driver, ' ', 'session', 'text')).toThrow();
    expect(records).toHaveLength(3);
  } finally { vi.useRealTimers(); }
});

it('routes read and record for every configured role with trusted startup identity', async () => {
  const temp = temporaryDirectory('handover-record-');
  const config = configuration(); config.handover = { driver: 'github', issue: 12 };
  const path = temp.path + '/config.yaml';
  config.state.directory = temp.path + '/managed';
  config.githubReadiness!.testFixture = true;
  coreStore(config).initialize();
  const comments: { body: string }[] = [];
  vi.spyOn(process, 'githubExec').mockImplementation((_command, _args, options) => { comments.push(readGithubInput(options, githubBodySchema)); return '{}'; });
  vi.spyOn(observation, 'githubPages').mockImplementation((endpoint, schema) => endpoint.includes('/comments') ? comments.map(comment => schema.parse(comment)) : []);
  const write = vi.fn<(text: string) => void>();
  const args = ['--config', path, '--role', 'implementer', '--session', 'worker'];
  try {
    writeFileSync(path, stringify(config));
    await runCli(['handover', 'record', ...args, '--text', 'Key facts; decisions; observations; questions; triggers', '--format', 'json'], write);
    expect(JSON.parse(write.mock.calls[0][0]) as unknown).toHaveProperty(['record', 'session'], 'worker');
    await runCli(['handover', 'read', ...args], write);
    expect(write.mock.calls[1][0]).toContain('Key facts; decisions');
    await runCli(['handover', ...args, '--format', 'json'], write);
    expect(JSON.parse(write.mock.calls[2][0])).toMatchObject({ records: [expect.any(Object) as unknown] });
    await runCli(['handover', 'record', ...args, '--text', 'replacement'], write);
    expect(write.mock.calls[3][0]).toContain('handover recorded');
    expect(() => runCli(['handover', 'record', ...args], write)).toThrow('requires --text');
    expect(() => runCli(['handover', 'read', ...args, '--text', 'invalid'], write)).toThrow('--text requires');
    expect(() => runCli(['handover', 'unknown', ...args], write)).toThrow();
    expect(() => runCli(['handover', 'read', ...args, '--role', 'unknown'], write)).toThrow('configured role');
    delete config.handover; writeFileSync(path, stringify(config));
    await runCli(['handover', 'record', ...args, '--text', 'local store remains'], write);
    delete config.githubReadiness; writeFileSync(path, stringify(config));
    await runCli(['handover', ...args], write);
    expect(() => runCli(['handover', ...args, '--inventory'], write)).toThrow('GitHub readiness');
  } finally { temp.remove(); }
});

it('reads bounded local checkpoints with provenance and preserves STOP, pending and binding authority', () => {
  const s = initializedInstallation();
  s.config.state.maxHandovers = 1;
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    state!.pending = [{ id: 'obligation', source: 'owner', obligation: 'Read back before cutover' }];
    state!.bindings.coordinator = { threadId: 'current', source: 'observed', observedAt: '2026-11-17T00:00:00.000Z', status: 'registered' };
    save(state!);
  });
  const before = s.store.read(), driver = localHandovers(s.config);
  const record = { role: 'coordinator', session: 'old', text: 'Current STOP and pending work; context only', recordedAt: '2026-11-17T00:00:00.000Z' };
  driver.append(record);
  driver.append({ ...record, text: 'older stale text', recordedAt: '2026-11-16T00:00:00.000Z' });
  expect(driver.read()).toMatchObject([{ ...record, source: 'handover record:old' }]);
  expect(() => driver.append({ ...record, session: 'another' })).toThrow('Handover bound');
  expect(s.store.read()).toMatchObject({ stop: before!.stop, pending: before!.pending, bindings: before!.bindings });
});

it.each([
  { restoration: { source: 'controlled snapshot', files: ['state.json'] } },
  { relocation: { from: '/controlled/source', to: '/controlled/destination', config: '/controlled/config' } },
  { maintenance: { selection: 'handovers', snapshot: '/controlled/snapshot', phase: 'apply', files: ['state.json'] } },
] as const)('reports checkpoints unknown through the actual CLI during pending core operation %j', async operation => {
  const s = initializedInstallation();
  const driver = localHandovers(s.config);
  const checkpoint = { role: 'coordinator', session: 'actual', text: 'STOP; source readback still owed', recordedAt: '2026-11-17T00:00:00.000Z' };
  driver.append(checkpoint);
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    state!.pending = [{ id: 'readback', source: 'owner', obligation: 'Verify checkpoints after the recorded operation' }];
    Object.assign(state!, operation); save(state!);
  });
  const path = join(s.store.directory, 'state.json'), before = readFileSync(path, 'utf8');
  let output = '';
  await runCli(['handover', 'read', '--config', s.file, '--role', 'coordinator', '--session', 'actual', '--format', 'json'], text => { output += text; });
  const result: unknown = JSON.parse(output);
  const maintenance: unknown = Object.values(operation)[0];
  expect(result).toMatchObject({ checkpointState: 'unknown', records: [], installationState: {
    stop: { active: true, source: 'OWNER STOP' }, pending: s.store.read()!.pending, maintenance,
  } });
  expect(result).toHaveProperty('checkpointReason', expect.stringContaining('installation maintenance pending'));
  expect(readFileSync(path, 'utf8')).toBe(before);
  expect(Object.values(s.store.read()!.handovers)).toEqual([{ ...checkpoint, source: 'handover record:actual' }]);
});
