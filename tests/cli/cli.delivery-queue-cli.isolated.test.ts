import { localInventory } from '../../src/findings/local-service.js';
import { add, queueState, root, run } from '../fixtures/delivery-queue-fixture.js';
import * as boardOwner from '../../src/board/board.js';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { z } from 'zod';
import * as cliOwner from '../../src/cli/cli.js';
import { parseConfig } from '../../src/config/config.js';
import { renderDeliveryQueue } from '../../src/delivery/deliver-queue.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const observedConfigurationSchema = z.looseObject({ revision: z.string() });
const configurationReceiptSchema = z.object({ configuration: observedConfigurationSchema });

it('routes CLI text and JSON and refuses extraneous selectors', async () => {
  const temp = temporaryDirectory('queue-');
  try {
    queueState.config.root = temp.path;
    queueState.config.context = {};
    for (const role of Object.values(queueState.config.roles)) role.context = [];
    const path = temp.path + '/config.yaml'; writeFileSync(path, stringify(queueState.config));
    const args = ['deliver-queue', '--config', path, '--role', 'coordinator', '--session', 'bound'];
    const write = vi.fn<(text: string) => void>();
    await cliOwner.runCli(args, write); expect(write.mock.calls[0][0]).toContain('delivered 0; skipped 0');
    await cliOwner.runCli([...args, '--max', '2', '--format', 'json'], write); expect(JSON.parse(write.mock.calls[1][0]) as unknown).toHaveProperty(['entries'], []);
    add(17);
    add(23);
    queueState.issues.get(23)!.state = 'closed';
    await cliOwner.runCli([...args, '--issues', '23,23', '--format', 'json'], write);
    expect(JSON.parse(write.mock.calls[2][0]) as unknown).toMatchObject({ entries: [{ issue: 23, status: 'skipped' }] });
    expect(queueState.merged).toEqual([]);
    expect(() => cliOwner.runCli([...args, '--issues', '17,0'], write)).toThrow('comma-separated positive issue numbers');
    const invalid = [args.concat('extra'), args.concat('--summary', 'x'),
      ...['--config', '--role', '--session'].map(flag => args.filter((_, index) => ![args.indexOf(flag), args.indexOf(flag) + 1].includes(index)))];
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
  queueState.config.priorities = ['same', 'same'];
  expect(() => parseConfig(queueState.config)).toThrow('Priorities must be unique');
});

it('records the exact real queue snapshot even in quiet mode, without an apply gate', async () => {
  const { applicationScenario } = await import('../fixtures/configuration/config-application.js');
  const { applicationStore } = await import('../../src/config/config-application-store.js');
  const s = applicationScenario();
  queueState.config = s.config;
  const args = ['deliver-queue', '--quiet', '--config', s.file, '--role', 'coordinator', '--session', 'bound', '--format', 'json'];
  const write = vi.fn<(text: string) => void>();
  await cliOwner.runCli(args, write);
  const first = configurationReceiptSchema.parse(JSON.parse(write.mock.calls[0][0])).configuration;
  expect(first).toMatchObject({ status: 'observed', strategy: 'serial', mode: 'serial' });
  expect(applicationStore(s.config).read()!.latestConsumedRevision).toBe(first.revision);
  s.config.delivery.strategy = 'batch'; s.persist();
  const missed = observedConfigurationSchema.parse(s.apply());
  vi.spyOn(boardOwner, 'projectBoard').mockReturnValue({ version: 1, kind: 'board', openPrs: 0, project: 'example', repository: 'maddevsio/i247', tasks: [], findings: [], findingState: localInventory(s.config, Date.now()), actionable: [] });
  const briefing = vi.fn<(text: string) => void>();
  await cliOwner.runCli(['briefing', '--config', s.file, '--role', 'coordinator', '--format', 'json'], briefing);
  expect(JSON.parse(briefing.mock.calls[0][0]) as unknown).toMatchObject({
    configuration: { revision: missed.revision, queueConsumption: { status: 'pending' } },
  });
  const human = vi.fn<(text: string) => void>();
  await cliOwner.runCli(['briefing', '--config', s.file, '--role', 'coordinator'], human);
  expect(human.mock.calls[0][0]).toContain(missed.revision);
  expect(human.mock.calls[0][0]).toContain('preserve active action snapshots');
  await cliOwner.runCli(args, write);
  const second = configurationReceiptSchema.parse(JSON.parse(write.mock.calls[1][0])).configuration;
  expect(second).toMatchObject({ status: 'observed', strategy: 'batch', mode: 'batch', batchMax: 3 });
  expect(second.revision).not.toBe(first.revision);
});
