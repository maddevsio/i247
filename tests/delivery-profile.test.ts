import { assign, data, review, run, verbState } from './task-verb-fixture.js';
import * as child from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { expect, it, vi } from 'vitest';

it('profiles delivery phases at the controlled gh process boundary', () => {
  run('task-result', { pr: 17, summary: 'Done' }); assign(); review();
  verbState.f.pull.draft = false;
  const start = vi.mocked(child.execFileSync).mock.calls.length;
  vi.spyOn(performance, 'now').mockImplementation(() => (vi.mocked(child.execFileSync).mock.calls.length - start) * 1000);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  const phases = stderr.mock.calls.map(call => String(call[0])).filter(line => !line.includes('started'));
  expect(phases).toMatchInlineSnapshot(`
    [
      "deliver: observe 1.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: readiness 11.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: merge 2.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: branch-cleanup 3.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: issue-close 3.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: issue-label 0.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: delivery-record 5.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: base-labels 0.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: dependents 1.0s; calls unknown, writes unknown, points unknown
    ",
      "deliver: total 26.0s; calls unknown, writes unknown, points unknown
    ",
    ]
  `);
  expect(phases.at(-1)).toMatch(/^deliver: total \d+\.0s; /);
  expect(vi.mocked(child.execFileSync).mock.calls.slice(start).filter(call => call[1]?.[0] === 'pr')).toHaveLength(1);
  stderr.mockRestore();
});
