import { add, queueState, root, run } from '../fixtures/delivery-queue-fixture.js';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as cliOwner from '../../src/cli/cli.js';
import { parseConfig } from '../../src/config/config.js';
import { renderDeliveryQueue } from '../../src/delivery/deliver-queue.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('routes CLI text and JSON and refuses extraneous selectors', async () => {
  const temp = temporaryDirectory('queue-');
  try {
    const path = temp.path + '/config.yaml'; writeFileSync(path, stringify(queueState.config));
    const args = ['deliver-queue', '--config', path, '--project', 'example', '--role', 'coordinator', '--session', 'bound'];
    const write = vi.fn();
    await cliOwner.runCli(args, write); expect(write.mock.calls[0][0]).toContain('delivered 0; skipped 0');
    await cliOwner.runCli([...args, '--max', '2', '--format', 'json'], write); expect(JSON.parse(write.mock.calls[1][0]).entries).toEqual([]);
    const invalid = [args.concat('extra'), args.concat('--summary', 'x'),
      ...['--config', '--project', '--role', '--session'].map(flag => args.filter((_, index) => ![args.indexOf(flag), args.indexOf(flag) + 1].includes(index)))];
    invalid.forEach(selectors => expect(() => cliOwner.runCli(selectors, write)).toThrow('requires'));
    expect(() => cliOwner.runCli([...args, '--max', '0'], write)).toThrow('positive');
    expect(renderDeliveryQueue({ kind: 'deliver-queue', project: 'example', entries: [{ issue: 1, pr: null, status: 'skipped', next: 'a\nb' }], delivered: 0, skipped: 1, remaining: 0 })).toContain('PR unknown skipped: a b');
  } finally { temp.remove(); }
});


it('preserves rate-limit refusals and validates priority configuration', async () => {
  add(1);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args?.[1] === root + '/pulls/1') throw new GithubRateLimit('rate limited');
    return transport(command, args, options);
  });
  await expect(run()).rejects.toThrow('rate limited');
  queueState.config.projects.example.priorities = ['same', 'same'];
  expect(() => parseConfig(queueState.config)).toThrow('Priorities must be unique');
});
