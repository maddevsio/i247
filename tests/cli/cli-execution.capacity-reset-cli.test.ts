import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as capacityReset from '../../src/capacity/capacity-reset.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as cli from '../../src/cli/cli.js';
import * as cliOwner from '../../src/cli/cli-execution.js';
import * as input from '../../src/cli/cli-input.js';
import * as files from 'node:fs';
import { resetConfig } from '../fixtures/reset-fixture.js';

let directory: ReturnType<typeof temporaryDirectory>;
beforeEach(() => { directory = temporaryDirectory('reset-cli-'); });
afterEach(() => { vi.restoreAllMocks(); directory.remove(); });

it('refuses a capacity read without either trusted identity field at the owning boundary', () => {
  for (const identity of [[], ['--role', 'coordinator'], ['--role', 'coordinator', '--session', '']]) {
    const context = input.cliInput(['capacity', '--config', 'unread-config.json', ...identity], vi.fn());
    expect(() => cliOwner.showCliCapacity(context)).toThrow('capacity requires config, role and session');
  }
});

it('requires trusted selectors and prints text and JSON through the owning handler', async () => {
  const config = directory.path + '/config.json'; files.writeFileSync(config, JSON.stringify(resetConfig()));
  const result = { provider: 'codex', outcome: 'reset' as const, idempotencyKey: 'key', remainingBankedResets: 2, report: 'codex reset reset; banked resets 2' };
  const consume = vi.spyOn(capacityReset, 'consumeCapacityReset').mockResolvedValue(result);
  const base = ['capacity-reset', '--config', config, '--project', 'example', '--provider', 'codex', '--role', 'coordinator', '--session', 'worker'];
  const output: string[] = [];
  await cli.runCli(base, value => output.push(value));
  await cli.runCli([...base, '--retry', '--format', 'json'], value => output.push(value));
  expect(output[0]).toBe(result.report + '\n'); expect(JSON.parse(output[1])).toEqual(result);
  expect(consume.mock.calls.map(call => call[4])).toEqual([false, true]);
  for (const key of ['config', 'project', 'provider', 'role', 'session']) {
    const context = input.cliInput(base, vi.fn()); delete context.values[key as keyof typeof context.values];
    expect(() => cliOwner.resetCliCapacity(context)).toThrow('requires');
  }
});
