import { readDeliverySnapshotResponse } from '../fixtures/input/delivery-snapshot-response.js';
import { data, prepareDeliveryCandidate, run, verbState } from '../fixtures/task-verb-fixture.js';
import { githubDelivery } from '../../src/delivery/github-delivery.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import * as child from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { commandAccounting, withGithubCommand } from '../../src/github/github-accounting.js';
import { expect, it, vi } from 'vitest';

it('profiles delivery phases at the controlled gh process boundary', async () => {
  prepareDeliveryCandidate();
  const start = vi.mocked(child.execFileSync).mock.calls.length;
  vi.spyOn(performance, 'now').mockImplementation(() => (vi.mocked(child.execFileSync).mock.calls.length - start) * 1000);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await withGithubCommand(() => {
    expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  });
  const phases = stderr.mock.calls.map(call => String(call[0])).filter(line => line.startsWith('deliver:') && !line.includes('started') && !line.includes('waiting on'));
  expect(phases).toMatchInlineSnapshot(`
    [
      "deliver: observe 2.0s; calls 2, writes 0, points 1
    ",
      "deliver: readiness 1.0s; calls 1, writes 0, points 1
    ",
      "deliver: merge 5.0s; calls 5, writes 1, points unknown
    ",
      "deliver: issue-close 3.0s; calls 3, writes 1, points unknown
    ",
      "deliver: delivery-record 3.0s; calls 3, writes 0, points unknown
    ",
      "deliver: issue-label 0.0s; calls 0, writes 0, points unknown
    ",
      "deliver: base-labels 0.0s; calls 0, writes 0, points unknown
    ",
      "deliver: branch-cleanup 3.0s; calls 3, writes 1, points unknown
    ",
      "deliver: dependents 1.0s; calls 1, writes 0, points unknown
    ",
      "deliver: total 18.0s; calls 18, writes 3, points unknown
    ",
    ]
  `);
  expect(phases.at(-1)).toMatch(/^deliver: total \d+\.0s; /);
  expect(vi.mocked(child.execFileSync).mock.calls.slice(start).filter(call => call[1]?.[0] === 'pr')).toHaveLength(1);
  stderr.mockRestore();
});

it('profiles workflow delivery readiness independently of CI waiting and merge effects', async () => {
  prepareDeliveryCandidate();
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  verbState.f.pull.body = 'Refresh readiness after current-base CI.';
  settings.stateLabels = Object.fromEntries(['in-progress', 'in-review', 'in-acceptance', 'changes-requested', 'needs-update', 'ready-to-deliver']
    .map(name => [name, { name, color: '123456' }])) as NonNullable<typeof settings.stateLabels>;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.[1] === 'graphql') {
      const response = readDeliverySnapshotResponse(String(transport(command, args, options)));
      const pull = response.data.repository.pullRequest;
      if (!pull) throw new Error('Missing pull request in delivery snapshot fixture');
      pull.files.nodes = [{ path: '.github/workflows/check.yml', changeType: 'MODIFIED' }];
      return 'HTTP/2 200\r\nX-OAuth-Scopes: repo, workflow\r\n\r\n' + JSON.stringify(response);
    }
    if (String(args?.[1]).includes('/files?')) return JSON.stringify([{ filename: '.github/workflows/check.yml' }]);
    if (args?.[1] === 'repos/maddevsio/i247' && args.includes('--include')) return 'HTTP/2 200\r\nX-OAuth-Scopes: repo, workflow\r\n\r\n{}';
    return transport(command, args, options);
  });
  for (const expected of [{ calls: 4, graphql: 1, rest: 3, writes: 2 }, { calls: 1, graphql: 1, rest: 0, writes: 0 }]) {
    await withGithubCommand(() => {
      expect(githubDelivery(settings, 17).readiness().head.sha).toBe(data.candidateSha);
      expect(commandAccounting()).toMatchObject(expected);
    });
  }
});
