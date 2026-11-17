import { assertBudget } from '../fixtures/github-budget.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { configuration } from '../fixtures/config-fixture.js';
import { cliInput } from '../../src/cli/cli-input.js';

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
      trial: { backend: 'i247', owner: config.topology.coordinator, timing: { kind: 'interval', intervalSeconds: 1 },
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

    await expect(runCli(['schedule', 'run', '--config', path, '--project', 'example', '--tick-seconds', '2'], vi.fn())).rejects.toThrow('--tick-seconds requires schedule loop');
    for (const tick of ['0', '-1', '0.5', '1000000']) {
      expect(() => runCli(['schedule', 'loop', '--config', path, '--project', 'example', '--tick-seconds', tick], vi.fn())).toThrow();
    }
    const loop = vi.spyOn(await import('../../src/schedules/schedule-loop.js'), 'loopSchedules').mockResolvedValue();
    await runCli(['schedule', 'loop', '--config', path, '--project', 'example'], vi.fn());
    expect(loop).toHaveBeenLastCalledWith(expect.anything(), 'example', expect.any(Function), undefined, false);
    await runCli(['schedule', 'loop', '--config', path, '--project', 'example', '--tick-seconds', '2', '--dry-run'], vi.fn());
    expect(loop).toHaveBeenLastCalledWith(expect.anything(), 'example', expect.any(Function), 2, true);

    for (const args of [['schedule'], ['schedule', 'bad', '--config', path, '--project', 'example'], ['schedule', 'run', '--config', path]]) {
      await expect(runScheduleCli(cliInput(args, vi.fn()))).rejects.toThrow('requires config and project');
    }
  } finally { vi.restoreAllMocks(); directory.remove(); }
});
