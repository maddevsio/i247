import * as configFile from '../../src/config/tracked-config.js';
import { expect, it, vi } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { admitCliWriter } from '../../src/cli/cli-admission.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { resumeOwnerStop } from '../../src/state/state-resume.js';
vi.mock('../../src/task/writer-release.js', () => ({ requireReleasedWriter: vi.fn() }));
import { expectSingleRefusal, mainProcessFixture } from '../fixtures/main-fixture.js';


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

it('registers the actual admitted writer, preserves STOP/obligations, and blocks new work during recovery', () => {
  const s = stateInstallation(); s.store.initialize();
  const context = (command = 'task-start') => cliInput([command, '--config', s.file, '--project', 'consumer', '--role', 'implementer', '--session', 'actual', '--issue', '1'], () => {});
  expect(() => admitCliWriter(context())).toThrow('OWNER resume');
  resumeOwnerStop(s.config, 'owner-resume:consumer', 'OWNER fixture instruction');
  s.store.update((state, save) => { state!.recovery.status = 'operator-reconciled'; state!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(state!); });
  admitCliWriter(context());
  expect(s.store.read()?.guards[`process:${process.pid}`]).toMatchObject({ pid: process.pid, source: 'Actual CLI writer invocation: task-start' });
  expect(s.store.read()?.recovery.status).toBe('unknown');
  s.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  expect(() => admitCliWriter(context())).toThrow('OWNER STOP');
  admitCliWriter(context('task-impl'));
  expect(s.store.read()).toMatchObject({ stop: { active: true }, pending: [{ id: 'loan' }] });
});
