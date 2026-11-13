import { expect, it, vi } from 'vitest';
import { boardCi } from '../../src/board/board-ci.js';
import * as api from '../../src/ci/ci-api.js';
import { candidateSha, configuration, nativeCiEvidence } from '../fixtures/fixture.js';
import { graphqlHead } from '../fixtures/board-graphql-fixture.js';

vi.mock('../../src/ci/ci-api.js', () => ({ ciApi: vi.fn() }));
function scenario() {
  const settings = configuration().projects.example.githubReadiness!;
  const native = nativeCiEvidence();
  const payload = graphqlHead();
  const suite = payload.checkSuites.nodes[0];
  vi.mocked(api.ciApi).mockReturnValue({ total_count: native.jobs.length, jobs: native.jobs });
  return { settings, native, payload, suite };
}
it('projects exact workflow/head/attempt evidence and retains REST job evidence URLs', () => {
  const { settings, native, payload } = scenario();
  const result = boardCi(settings, candidateSha, payload);
  expect(result.status).toBe('success'); expect(result.jobs).toEqual(native.jobs);
  expect(result.run).toMatchObject({ id: native.run!.id, run_attempt: native.run!.run_attempt, path: native.run!.path });
  expect(api.ciApi).toHaveBeenCalledWith(expect.stringContaining(`/attempts/${native.run!.run_attempt}/jobs`));
});
it('keeps missing configuration, non-Actions suites and unrelated events out of readiness', () => {
  const { settings, payload, suite } = scenario();
  expect(boardCi({ ...settings, ciSource: undefined }, candidateSha, null).reason).toBe('unconfigured');
  for (const row of [{ ...suite, app: null }, { ...suite, app: { slug: 'other' } }, { ...suite, workflowRun: null }, { ...suite, workflowRun: { ...suite.workflowRun, file: { path: 'other.yml' } } }, { ...suite, workflowRun: { ...suite.workflowRun, event: 'pull_request' } }]) {
    payload.checkSuites.nodes = [row as typeof suite];
    expect(boardCi(settings, candidateSha, payload).status).toBe('no-run');
  }
});
it('does not accept incomplete collections, changed heads or mismatched job attempts', () => {
  const { settings, native, payload } = scenario();
  expect(() => boardCi(settings, 'b'.repeat(40), payload)).toThrow('head changed');
  expect(() => boardCi(settings, candidateSha, { ...payload, checkSuites: { ...payload.checkSuites, pageInfo: { hasNextPage: true } } })).toThrow();
  vi.mocked(api.ciApi).mockReturnValue({ total_count: 2, jobs: [] });
  expect(() => boardCi(settings, candidateSha, payload)).toThrow('Incomplete');
  vi.mocked(api.ciApi).mockReturnValue({ total_count: 1, jobs: [{ ...native.jobs[0], run_attempt: 99 }] });
  expect(() => boardCi(settings, candidateSha, payload)).toThrow('identity mismatch');
});
it('selects older verified green and preserves pending preference across unsuccessful runs', () => {
  const { settings, payload, suite, native } = scenario();
  suite.status = 'IN_PROGRESS'; suite.conclusion = 'FAILURE';
  payload.checkSuites.nodes = [suite, { ...suite, status: 'COMPLETED', conclusion: 'FAILURE', workflowRun: { ...suite.workflowRun, url: suite.workflowRun.url.replace(/\d+$/, '99') } }];
  vi.mocked(api.ciApi).mockImplementation(path => ({ total_count: 1, jobs: [{ ...native.jobs[0], run_id: path.includes('/99/') ? 99 : native.run!.id, status: path.includes('/99/') ? 'completed' : 'in_progress', conclusion: 'failure' }] }));
  suite.checkRuns.nodes[0].status = 'IN_PROGRESS';
  expect(boardCi(settings, candidateSha, payload).status).toBe('pending');
});
it('refuses unmapped check evidence and projects nullable conclusions truthfully', () => {
  const { settings, payload, suite } = scenario();
  suite.checkRuns.nodes = [];
  expect(() => boardCi(settings, candidateSha, payload)).toThrow('evidence URL mismatch');
  const other = scenario();
  other.suite.conclusion = null as unknown as string;
  other.suite.checkRuns.nodes[0].conclusion = null as unknown as string;
  expect(boardCi(other.settings, candidateSha, other.payload).status).toBe('failure');
});
it('retains the first failed candidate unless a later candidate is pending', () => {
  const { settings, payload, suite, native } = scenario();
  suite.conclusion = 'FAILURE'; suite.checkRuns.nodes[0].conclusion = 'FAILURE';
  payload.checkSuites.nodes.push({ ...suite, workflowRun: { ...suite.workflowRun, url: suite.workflowRun.url.replace(/\d+$/, '99') } });
  vi.mocked(api.ciApi).mockImplementation(path => ({ total_count: 1, jobs: [{ ...native.jobs[0], run_id: path.includes('/99/') ? 99 : native.run!.id }] }));
  expect(boardCi(settings, candidateSha, payload).status).toBe('failure');
});

it('matches legacy job URLs across transports while rejecting unrelated repository jobs', () => {
  const { settings, native, payload, suite } = scenario();
  native.jobs[0].html_url = 'https://github.com/maddevsio/i247/actions/runs/42/job/100';
  suite.checkRuns.nodes[0].detailsUrl = native.jobs[0].html_url.replace('/i247/', '/project-24-7/');
  expect(boardCi(settings, candidateSha, payload).status).toBe('success');
  suite.checkRuns.nodes[0].detailsUrl = native.jobs[0].html_url.replace('/maddevsio/', '/other/');
  expect(() => boardCi(settings, candidateSha, payload)).toThrow('evidence URL mismatch');
  suite.checkRuns.nodes[0].detailsUrl = null as unknown as string;
  expect(() => boardCi(settings, candidateSha, payload)).toThrow('evidence URL mismatch');
});
