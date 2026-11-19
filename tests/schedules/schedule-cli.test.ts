import { assertBudget } from '../fixtures/github-budget.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { configuration } from '../fixtures/config-fixture.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig } from '../../src/config/config-file.js';

it('runs configured schedules through flags and JSON, rendering only messages', async () => {
  const { runScheduleCli } = await import('../../src/schedules/schedule-cli.js');
  const { runCli } = await import('../../src/cli/cli.js');
  const directory = temporaryDirectory('schedule-cli-');
  const config = configuration();
  config.root = directory.path;
  const path = directory.path + '/factory.json';
  const request = directory.path + '/request.json';
  config.context = {};
  Object.assign(config, {
    sensors: { custom: { command: [process.execPath, '-e', 'console.log(JSON.stringify({value:1}))'] } },
    scheduling: { command: [process.execPath, '-e', 'if(process.argv[1]!=="thread"||process.argv[2]!=="send") process.exit(1)', '--'], threads: { implementer: 'thread' }, schedules: {
      trial: { backend: 'i247', owner: 'coordinator', timing: { kind: 'interval', intervalSeconds: 1 },
        audience: ['implementer'], contents: { kind: 'sensors', sensors: ['custom'], condition: 'changed' } },
    } },
  });
  writeFileSync(path, JSON.stringify(config));
  writeFileSync(request, JSON.stringify({ command: 'run', project: 'example', 'dry-run': true }));
  try {
    for (const format of ['text', 'json']) {
      const write = vi.fn();
      await runCli(['schedule', 'run', '--project', 'example', '--config', path, '--dry-run', '--format', format], write);
      expect(write.mock.calls[0][0]).toContain(format === 'json' ? '"status": "dry-run"' : 'dry-run · implementer');
    }
    await assertBudget('schedule command digest', () => runCli(['schedule', '--config', path, '--input', request], vi.fn()));
    await runCli(['schedule', 'run', '--config', path, '--project', 'example'], vi.fn());

    await expect(runCli(['schedule', 'status', '--config', path, '--send-owner-now'], vi.fn())).rejects.toThrow('--send-owner-now requires schedule run');
    await expect(runCli(['schedule', 'run', '--config', path, '--send-owner-now'], vi.fn())).rejects.toThrow('Immediate owner digest requires');
    await expect(runCli(['schedule', 'run', '--config', path, '--project', 'example', '--tick-seconds', '2'], vi.fn())).rejects.toThrow('--tick-seconds requires schedule loop');
    for (const tick of ['0', '-1', '0.5', '1000000']) {
      expect(() => runCli(['schedule', 'loop', '--config', path, '--project', 'example', '--tick-seconds', tick], vi.fn())).toThrow();
    }
    const loop = vi.spyOn(await import('../../src/schedules/schedule-loop.js'), 'loopSchedules').mockResolvedValue(undefined);
    await runCli(['schedule', 'loop', '--config', path, '--project', 'example'], vi.fn());
    expect(loop).toHaveBeenLastCalledWith(expect.anything(), 'example', expect.any(Function), undefined, false, path);
    await runCli(['schedule', 'loop', '--config', path, '--project', 'example', '--tick-seconds', '2', '--dry-run'], vi.fn());
    expect(loop).toHaveBeenLastCalledWith(expect.anything(), 'example', expect.any(Function), 2, true, path);
    const result = { status: 'reused' as const, pid: 112233,
      processIdentity: { instance: 'boot:42', installation: 'installation', backend: 'i247' as const, verified: true as const },
      configuration: { recordedLoopAcceptedRevision: 'A' as string | null, desiredRevision: 'B', acceptanceBinding: 'unbound' as const,
        adoption: 'pending' as 'pending' | 'unknown', consumption: 'unknown' as const } };
    loop.mockResolvedValue(result);
    const reused = vi.fn();
    await runCli(['schedule', 'loop', '--config', path, '--project', 'example'], reused);
    expect(reused).toHaveBeenLastCalledWith('Reusing verified i247 scheduler PID 112233; instance boot:42; installation installation; backend i247; no second loop started\n'
      + 'recorded loop acceptance (unbound): A\ndesired revision: B\nadoption: pending; configuration consumption by this process: unknown\n');
    result.configuration.recordedLoopAcceptedRevision = null; result.configuration.adoption = 'unknown';
    await runCli(['schedule', 'loop', '--config', path, '--project', 'example'], reused);
    expect(reused.mock.calls.at(-1)![0]).toContain('recorded loop acceptance (unbound): unknown');
    expect(reused.mock.calls.at(-1)![0]).toContain('adoption: unknown');
    await runCli(['schedule', 'loop', '--config', path, '--project', 'example', '--format', 'json'], reused);
    expect(JSON.parse(reused.mock.calls.at(-1)![0])).toEqual(result);

    for (const args of [['schedule'], ['schedule', 'bad', '--config', path, '--project', 'example'], ['schedule', 'run', '--config', path]]) {
      await expect(runScheduleCli(cliInput(args, vi.fn()))).rejects.toThrow('requires config and project');
    }
  } finally { vi.restoreAllMocks(); directory.remove(); }
});

it('shows an actionable manual T3 plan and binds an actual receipt through the owning CLI without creating a task', async () => {
  const s = stateInstallation();
  s.config.githubReadiness!.testFixture = true;
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: {
    reminder: { backend: 't3', owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 },
      contents: { kind: 'prompt', prompt: 'Inspect current obligations.' } },
  } });
  writeFileSync(s.file, JSON.stringify(s.config));
  const args = ['--config', s.file, '--project', s.config.id], output = vi.fn();
  await runCli(['schedule', 'status', ...args], output);
  expect(output.mock.lastCall![0]).toContain('installation: unknown; desired revision: unknown');
  s.store.initialize();
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-actual`, 'Controlled host readback');
  s.store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  writeFileSync(s.file, JSON.stringify(s.config));
  await runCli(['schedule', 'status', ...args], output);
  expect(output.mock.lastCall![0]).toContain('missing');
  expect(output.mock.lastCall![0]).toContain('Inspect current obligations.');
  const receipt = s.temp.path + '/receipt.json', at = new Date().toISOString();
  writeFileSync(receipt, JSON.stringify({ installationId: s.store.read()!.installation.id, scheduleId: 'reminder', backend: 't3',
    schedulerId: 'observed-task', observedAt: at, source: 'Controlled actual task listing', availability: 'observed', enabled: true,
    nextRunAt: new Date(Date.now() + 60000).toISOString(), ownerSession: 'coordinator-actual', recipients: { supervisor: 'supervisor-actual' },
    acceptedRevision: desiredRevision(loadConfig(s.file)), timing: s.config.scheduling.schedules.reminder.timing,
    contents: s.config.scheduling.schedules.reminder.contents }));
  const bind = ['schedule', 'bind', ...args, '--role', 'coordinator', '--session', 'coordinator-actual', '--input-file', receipt];
  await runCli(bind, output);
  expect(output.mock.lastCall![0]).toContain('recorded');
  await runCli(bind, output);
  expect(output.mock.lastCall![0]).toContain('unchanged');
  await runCli(['schedule', 'status', ...args, '--format', 'json'], output);
  expect(JSON.parse(output.mock.lastCall![0])).toMatchObject({ installationId: s.store.read()!.installation.id, healthy: true, schedules: [{ status: 'active' }] });
  await expect(runCli(['schedule', 'bind', ...args], output)).rejects.toThrow('trusted role/session');
  await expect(runCli(['schedule', 'status', ...args, '--input-file', receipt], output)).rejects.toThrow('requires schedule bind');
  await expect(runCli(['schedule', 'status', ...args, '--dry-run'], output)).rejects.toThrow('observes only');
  writeFileSync(receipt, '{unreadable backend readback');
  await expect(runCli(bind, output)).rejects.toThrow('readable JSON backend receipt');
});
