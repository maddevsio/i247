import * as configFile from '../../src/config/tracked-config.js';
import { expect, it, vi } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { admitCliWriter } from '../../src/cli/cli-admission.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { resumeOwnerStop } from '../../src/state/state-resume.js';
vi.mock('../../src/task/writer-release.js', () => ({ requireReleasedWriter: vi.fn() }));
import { expectSingleRefusal, mainProcessFixture } from '../fixtures/main-fixture.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { registerBinding, sessionBindingKey } from '../../src/config/state/bindings.js';


it('refuses branch writes with a single runtime diagnostic before any external write', () => {
  const directory = mainProcessFixture('branch-write-');
  try {
    const config = configFile.readTrackedConfig('tests/fixtures/factory.yaml');
    delete config.operational;
    const path = directory.file('config.json', JSON.stringify(config));
    const result = directory.run(['--quiet', '--config', path, '--project', 'i247', '--role', 'implementer', '--session', 'builder', '--issue', '181', 'task-start'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
    expectSingleRefusal(result);
    expect(result.stderr).toContain('refused: Live writes require a verified release; use ');
  } finally { directory.remove(); }
});

it('checks delegate placement after normal writer observation without granting assignment authority', () => {
  const s = stateInstallation(); s.store.initialize();
  s.config.topology = { coordinator: 'coordinator', entrypoint: 'supervisor', roles: Object.fromEntries(Object.keys(s.config.roles).map(role => [role, {
    placement: role === 'implementer' ? 'delegate' : 'standalone',
    ...(role === 'implementer' ? { parent: 'coordinator' } : {}), coordinating: role === 'coordinator', entrypoint: role === 'supervisor',
  }])) };
  writeFileSync(s.file, stringify(s.config));
  resumeOwnerStop(s.config, 'owner-resume:consumer', 'Explicit OWNER instruction');
  const context = () => cliInput(['task-start', '--config', s.file, '--project', 'consumer', '--role', 'implementer', '--session', 'actual', '--issue', '1'], () => {});
  expect(() => admitCliWriter(context())).toThrow('Missing current delegate placement receipt');
  expect(s.store.read()?.guards[`process:${process.pid}`]).toHaveProperty('pid', process.pid);
  registerBinding(s.config, 'coordinator', 'parent', 'Host parent receipt');
  registerBinding(s.config, sessionBindingKey('implementer', 'actual', '1'), 'actual', 'Host delegate receipt', {
    kind: 'delegate', role: 'implementer', task: '1', parentRole: 'coordinator', parentThreadId: 'parent',
  });
  expect(admitCliWriter(context())?.topology.entrypoint).toBe('supervisor');
  s.config.topology.roles = { ...s.config.topology.roles, implementer: { placement: 'standalone' } };
  writeFileSync(s.file, stringify(s.config));
  expect(() => admitCliWriter(context())).toThrow('conflicts with the configured graph');
});

it('registers the actual admitted writer, preserves STOP/obligations, and blocks new work during recovery', () => {
  const s = stateInstallation(); s.store.initialize();
  const context = (command = 'task-start') => cliInput([command, '--config', s.file, '--project', 'consumer', '--role', 'implementer', '--session', 'actual', '--issue', '1'], () => {});
  expect(() => admitCliWriter(context())).toThrow('OWNER resume');
  resumeOwnerStop(s.config, 'owner-resume:consumer', 'OWNER fixture instruction');
  registerBinding(s.config, 'coordinator', 'parent', 'Observed parent receipt');
  registerBinding(s.config, sessionBindingKey('implementer', 'actual', '1'), 'actual', 'Observed delegate receipt', {
    kind: 'delegate', role: 'implementer', task: '1', parentRole: 'coordinator', parentThreadId: 'parent',
  });
  s.store.update((state, save) => { state!.recovery.status = 'operator-reconciled'; state!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(state!); });
  admitCliWriter(context());
  expect(s.store.read()?.guards[`process:${process.pid}`]).toMatchObject({ pid: process.pid, source: 'Actual CLI writer invocation: task-start' });
  expect(s.store.read()?.recovery.status).toBe('unknown');
  s.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  expect(() => admitCliWriter(context())).toThrow('OWNER STOP');
  admitCliWriter(context('task-impl'));
  expect(s.store.read()).toMatchObject({ stop: { active: true }, pending: [{ id: 'loan' }] });
});

it('keeps writer observation when no GitHub contract or caller session is supplied', () => {
  const s = stateInstallation(); s.store.initialize();
  delete s.config.githubReadiness;
  writeFileSync(s.file, stringify(s.config));
  resumeOwnerStop(s.config, 'owner-resume:consumer', 'Explicit OWNER instruction');
  expect(admitCliWriter(cliInput(['task-start', '--config', s.file, '--project', 'consumer'], () => {}))).toBeUndefined();
  expect(s.store.read()?.guards[`process:${process.pid}`]).toHaveProperty('pid', process.pid);
});
