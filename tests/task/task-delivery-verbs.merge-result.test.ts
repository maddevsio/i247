import { assign, configured, data, decide, mergeCalls, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as api from '../../src/ci/ci-api.js';
import { mergeResultTitle } from '../../src/ci/ci-merge-result.js';

function candidate() {
  const f = verbState.f;
  const state = f.state();
  state.assignment!.scope = ['SCOPE', 'REVIEW', 'ACCEPTANCE'];
  f.setState(state);
  const settings = configured();
  settings.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'Merge CI', source: 'ci', next: 'Run merge CI', requiredForDelivery: true });
  assign(); review(); assign('acceptor'); decide(); assign('business'); decide('business');
  f.pull.draft = false;
  f.config.projects.example.delivery = { freshness: 'merge-result' };
  settings.delivery = f.config.projects.example.delivery;
  const merge = 'c'.repeat(40), base = data.previousSha;
  f.pull.base.sha = base;
  f.pull.merge_commit_sha = merge;
  f.ciSpy.mockRestore();
  const native = data.nativeCiEvidence();
  const observed = { ...native.run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, f.pull.head.sha, base) };
  vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint.endsWith('/pulls/17')) return f.pull;
    if (endpoint.includes('/branches/')) return { commit: { sha: f.pull.base.sha } };
    if (endpoint.endsWith(`/commits/${merge}`)) return { sha: merge, parents: [{ sha: f.pull.base.sha }, { sha: f.pull.head.sha }] };
    if (endpoint.includes('/runs?')) return { total_count: 1, workflow_runs: [observed] };
    if (endpoint.endsWith('/runs/42')) return observed;
    return { total_count: 1, jobs: native.jobs };
  });
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => String(args[1]?.[1]).includes('/compare/') ? JSON.stringify({ behind_by: 3 }) : String(args[1]?.[1]).endsWith('/branches/main') ? JSON.stringify({ commit: { sha: f.pull.base.sha } }) : transport(...args));
  return { f, observed, merge, before: f.state(), head: f.pull.head.sha };
}

it('delivers a behind clean PR without commits or repeated result/review/acceptance', () => {
  const c = candidate();
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true, head: c.head });
  const after = c.f.state();
  expect(after.progress).toEqual(c.before.progress);
  expect(after.decisions).toEqual(c.before.decisions);
  expect(c.f.pull.head.sha).toBe(c.head);
  expect(c.f.pull.body).toContain(c.merge);
  expect(mergeCalls()).toHaveLength(1);
  expect(vi.mocked(child.execFileSync).mock.calls.some(call => call[0] === 'git' && call[1]?.[0] === 'push')).toBe(false);
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  expect(mergeCalls()).toHaveLength(1);
});

it('refuses old-base CI, retaining decisions until only CI becomes current', () => {
  const c = candidate();
  c.f.pull.base.sha = 'd'.repeat(40);
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('ci-dispatch');
  expect(mergeCalls()).toHaveLength(0);
  expect(c.f.state().progress).toEqual(c.before.progress);
  expect(c.f.state().decisions).toEqual(c.before.decisions);
  c.observed.display_title = mergeResultTitle('17', c.merge, c.head, c.f.pull.base.sha);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => String(args[1]?.[1]).includes('/branches/main') ? JSON.stringify({ commit: { sha: c.f.pull.base.sha } }) : transport(...args));
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
});
