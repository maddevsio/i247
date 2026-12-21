import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { z } from 'zod';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { resolveBinding } from '../../src/config/state/bindings.js';
import { stateContext } from '../../src/config/state/context.js';
import { directoryHealth } from '../../src/state/directory-health.js';
import { stateInstallation, stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { mainOutput } from '../fixtures/input/main-output.js';

const stateHealthOutput = z.looseObject({ inventory: z.record(z.string(), z.unknown()) });
const actor = ['--role', 'coordinator', '--session', 'observed-operator'];

function stateCli(s: ReturnType<typeof stateInstallation>) {
  s.config.githubReadiness!.testFixture = true;
  writeFileSync(s.file, stringify(s.config));
  const run = mainOutput();
  return (command: string, ...args: string[]) => run('state', command, '--config', s.file, ...args);
}

it('prints health and existing diagnostics on stdout with the established check and status exits', async () => {
  const s = stateInstallation(), invoke = stateCli(s);
  expect((await invoke('status', '--format', 'text')).stdout).toContain('State status: FAILED · 0 files checked');
  expect((await invoke('initialize', '--value', 'acknowledge-unknown:consumer', ...actor)).stdout).toContain('State initialize: initialized');
  expect((await invoke('initialize', '--value', 'acknowledge-unknown:consumer', ...actor)).stdout).toContain('State initialize: already initialized');
  expect(await invoke('check', '--format', 'text')).toMatchObject({ exit: 0, stdout: 'State check: OK · 1 file checked\n' });
  const state = join(s.store.directory, 'state.json'), original = readFileSync(state, 'utf8');
  const { stdout, exit } = await invoke('check', '--format', 'json');
  const { inventory, ...facts } = stateHealthOutput.parse(JSON.parse(stdout));
  expect(exit).toBe(0);
  expect(Object.keys(inventory)).toEqual(['core', 'legacyApplication', 'runtimeRemaining', 'disposable', 'external']);
  expect(facts).toEqual(JSON.parse(JSON.stringify({
    ...directoryHealth(s.config), operational: stateContext(s.config),
    bindings: ['supervision', 'delivery-authority', ...Object.keys(s.config.roles)].map(key => resolveBinding(s.config, key)),
  })));
  const initialized = await invoke('status', '--format', 'json');
  expect(initialized.exit).toBe(0);
  expect(JSON.parse(initialized.stdout)).toMatchObject({ ...facts, next: asymmetric.stringContaining('writer/guard inventory') });
  expect((await invoke('status', '--format', 'text')).stdout).toContain('OWNER STOP: unknown · recovery: unknown');

  writeFileSync(state, '{broken');
  const invalid = await invoke('check', '--format', 'text');
  expect(invalid).toMatchObject({ exit: 2, stdout: asymmetric.stringMatching(/^State check: FAILED · 1 file checked\n/) });
  expect(invalid.stdout).toContain('local-only records and operational facts unknown.');
  expect(await invoke('status', '--format', 'text')).toMatchObject({ exit: 0, stdout: asymmetric.stringContaining('Operational state: unavailable') });
  const failure = await invoke('check', '--format', 'json');
  expect(failure.exit).toBe(2);
  expect(JSON.parse(failure.stdout)).toMatchObject({ valid: false, count: 1, operational: { status: 'unavailable' }, violations: asymmetric.arrayContaining([asymmetric.stringContaining('State absent or invalid')]) });
  const status = await invoke('status', '--format', 'json');
  expect(status.exit).toBe(0);
  expect(JSON.parse(status.stdout)).toMatchObject({ missingState: { paths: [
    { path: state, status: 'found', identity: { status: 'could not verify' }, reason: asymmetric.stringContaining('Corrupt managed state') },
    { status: 'not found' }, { status: 'not found' },
  ] } });
  expect(readFileSync(state, 'utf8')).toBe('{broken');
  writeFileSync(state, original);
});

it('reports previews, completed maintenance and repeat requests from the isolated stopped installation', async () => {
  const s = stoppedInstallation(), invoke = stateCli(s), snapshot = s.store.directory + '.snapshot';
  const mutate = (command: string, ...args: string[]) => invoke(command, ...actor, ...args);
  expect((await invoke('status')).stdout).toContain('OWNER STOP: active · recovery: operator-reconciled (hold)');
  expect((await invoke('clean')).stdout).toContain('State clean: preview · 0 selected · 0 removed · 1 preserved');
  expect((await mutate('clean', '--apply')).stdout).toContain('State clean: applied');
  expect((await invoke('reset', '--key', 'all')).stdout).toContain('State reset: preview · all');
  expect((await mutate('reset', '--key', 'all', '--value', 'destroy:consumer:all', '--apply')).stdout).toContain(`Snapshot: ${snapshot}`);
  expect((await invoke('status')).stdout).toContain('· uninitialized');
  expect((await invoke('restore', '--value', snapshot)).stdout).toContain(`State restore: preview · ${snapshot} · files: 1`);
  expect((await mutate('restore', '--value', snapshot, '--apply')).stdout).toContain('State restore: applied');
  expect((await mutate('restore', '--value', snapshot, '--apply')).stdout).toContain('State restore: already restored');
  const target = join(s.temp.path, 'state-export.json');
  expect((await mutate('export', '--value', target)).stdout).toBe(`State export: ${target}\n`);
  expect(readFileSync(target, 'utf8')).toBe(readFileSync(join(s.store.directory, 'state.json'), 'utf8'));
  expect((await mutate('resume', '--value', 'owner-resume:consumer', '--text', 'Owner instruction')).stdout).toContain('OWNER resume recorded');
  expect((await invoke('status')).stdout).toContain('OWNER STOP: cleared');
  expect((await mutate('stop', '--value', 'owner-stop:consumer', '--text', 'Owner instruction')).stdout).toContain('OWNER STOP recorded');
  expect((await invoke('status')).stdout).toContain('OWNER STOP: active');
});

it('renders imported observations, recorded obligations, bindings and guard receipts', async () => {
  const s = stoppedInstallation(), invoke = stateCli(s);
  const mutate = (command: string, ...args: string[]) => invoke(command, ...actor, ...args);
  const source = join(s.temp.path, 'observed.json');
  writeFileSync(source, JSON.stringify({ schemaVersion: 1, project: 'consumer', observedAt: '2026-01-01T00:00:00.000Z',
    source: 'Fixture receipt', pending: [{ id: 'loan', source: 'Fixture receipt', obligation: 'return' }] }));
  expect((await invoke('import', '--value', source)).stdout).toContain('State import: preview');
  expect((await mutate('import', '--value', source, '--apply')).stdout).toContain('State import: applied');
  expect((await mutate('import', '--value', source, '--apply')).stdout).toContain('State import: already imported');
  const obligation = ['--key', 'loan', '--value', 'handed-off', '--text', 'Handoff receipt'];
  expect((await mutate('reconcile', ...obligation)).stdout).toBe('State reconcile: loan · handed-off\n');
  expect((await mutate('reconcile', ...obligation)).stdout).toBe('State reconcile: loan · handed-off · already recorded\n');
  expect((await mutate('reconcile', '--value', 'external-obligations-reconciled', '--text', 'Observed boundary')).stdout).toContain('State reconcile: operator-reconciled');
  const bind = (key: string) => mutate('bind', '--key', key, '--value', 'actual-thread', '--text', 'Observed receipt');
  expect((await bind('audience')).stdout).toBe('State bind: audience → actual-thread\n');
  s.config.supervisor = { ...s.config.supervisor!, threadId: 'pinned-thread' };
  writeFileSync(s.file, stringify(s.config));
  expect((await bind('supervision')).stdout).toContain('configuration pin remains authoritative');
  expect((await mutate('guard', '--key', 'fixture', '--value', String(process.pid), '--text', 'Current process')).stdout).toContain(`PID ${process.pid} recorded`);
});

it('distinguishes relocation preview, applied location and an already selected directory', async () => {
  const s = stoppedInstallation(), invoke = stateCli(s), target = join(s.temp.path, 'moved');
  s.store.update((state, save) => {
    state!.relocation = { from: s.store.directory, to: target, config: s.file };
    save(state!);
  });
  expect((await invoke('status')).stdout).toContain('Maintenance pending.');
  expect((await invoke('relocate', '--value', target)).stdout).toContain(`State relocate: preview · ${s.store.directory} → ${target}`);
  expect((await invoke('relocate', '--value', target, '--apply', '--text', 'move:consumer', ...actor)).stdout).toContain(`State relocate: applied · ${target}`);
  expect((await invoke('relocate', '--value', target)).stdout).toBe(`State relocate: already selected · ${target}\n`);
});
