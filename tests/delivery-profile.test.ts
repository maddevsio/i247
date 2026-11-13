import { data, prepareDeliveryCandidate, run } from './task-verb-fixture.js';
import * as child from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { withGithubCommand } from '../src/github-accounting.js';
import { expect, it, vi } from 'vitest';

it('profiles delivery phases at the controlled gh process boundary', () => {
  prepareDeliveryCandidate();
  const start = vi.mocked(child.execFileSync).mock.calls.length;
  vi.spyOn(performance, 'now').mockImplementation(() => (vi.mocked(child.execFileSync).mock.calls.length - start) * 1000);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  withGithubCommand(() => {
    expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  });
  const phases = stderr.mock.calls.map(call => String(call[0])).filter(line => line.startsWith('deliver:') && !line.includes('started') && !line.includes('waiting on'));
  expect(phases).toMatchInlineSnapshot(`
    [
      "deliver: observe 2.0s; calls 2, writes 0, points 1
    ",
      "deliver: readiness 5.0s; calls 5, writes 1, points 1
    ",
      "deliver: merge 5.0s; calls 5, writes 1, points unknown
    ",
      "deliver: references 0.0s; calls 0, writes 0, points unknown
    ",
      "deliver: branch-cleanup 3.0s; calls 3, writes 1, points unknown
    ",
      "deliver: issue-close 3.0s; calls 3, writes 1, points unknown
    ",
      "deliver: delivery-record 5.0s; calls 5, writes 1, points unknown
    ",
      "deliver: issue-label 0.0s; calls 0, writes 0, points unknown
    ",
      "deliver: base-labels 0.0s; calls 0, writes 0, points unknown
    ",
      "deliver: dependents 1.0s; calls 1, writes 0, points unknown
    ",
      "deliver: total 24.0s; calls 24, writes 5, points unknown
    ",
    ]
  `);
  expect(phases.at(-1)).toMatch(/^deliver: total \d+\.0s; /);
  expect(vi.mocked(child.execFileSync).mock.calls.slice(start).filter(call => call[1]?.[0] === 'pr')).toHaveLength(1);
  stderr.mockRestore();
});
