import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../../src/ci/ci-api.js';
import * as artifacts from '../../src/ci/ci-brief.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';

const run = nativeCiEvidence().run;
const stages = ['tests', 'conformance', 'lint', 'build', 'skipped'].map((name, index) => ({ name,
  status: 'passed' as const, duration_ms: index === 4 ? null : [375000, 230000, 5000, 5000][index], diagnostic: null, metrics: {} }));
const report = { version: 1 as const, sha: run.head_sha, run: String(run.id), attempt: String(run.run_attempt), ref: 'main', pr: '', expected_stages: [], links: [], stages };
const claim = `Verify candidate identity · PR #17 · merge ${'b'.repeat(40)} · head ${run.head_sha} · base ${'c'.repeat(40)} · Checks`;
function fixture() {
  const config = configuration();
  const read = vi.spyOn(api, 'ciApi').mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [run] } : { jobs: [{ steps: [{ name: 'checkout' }, { name: claim }] }] });
  const check = vi.spyOn(artifacts, 'readCheckArtifact').mockReturnValue(report);
  const tests = vi.spyOn(artifacts, 'readCiArtifact').mockImplementation((_repo, _run, _name, _file, parse) => parse({ final: true,
    files: [{ file: 'b', duration_ms: 1000 }, { file: 'c', duration_ms: 10000 }, { file: 'a', duration_ms: 10000 }, { file: 'd', duration_ms: 100 }] }));
  return { config, read, check, tests };
}
afterEach(() => vi.restoreAllMocks());

it('renders second resolution and three slowest steps/files for candidate and main', async () => {
  const { config, check } = fixture();
  const result = await sense(config, 'example', 'ci-times');
  expect(renderSense(result)).toContain('candidate: steps median 118s, max 375s; top steps tests 375s, conformance 230s, build 5s; top files a 10s, c 10s, b 1s');
  expect(renderSense(result)).toContain('main: steps median 118s, max 375s');
  expect(check.mock.calls.map(call => call[1].sha)).toEqual(['b'.repeat(40), run.head_sha]);
});

it('skips short passes, missing reports and missing candidate identities; retains unknown files', async () => {
  const { config, read, check, tests } = fixture();
  check.mockReturnValue(null);
  expect(renderSense(await sense(config, 'example', 'ci-times'))).toContain('candidate: unknown; main: unknown');
  check.mockReturnValue({ ...report, stages: [] });
  await sense(config, 'example', 'ci-times');
  check.mockReturnValue({ ...report, stages: [{ ...stages[0], status: 'skipped' }] });
  await sense(config, 'example', 'ci-times');
  check.mockReturnValue({ ...report, stages: [{ ...stages[0], duration_ms: null }] });
  tests.mockReturnValue(null);
  expect(renderSense(await sense(config, 'example', 'ci-times'))).toContain('steps median unknown, max unknown; top steps unknown; top files unknown');
  read.mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [run] } : { jobs: [{}] });
  await sense(config, 'example', 'ci-times');
  read.mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [run] } : { jobs: [{ steps: [{ name: 'checkout' }, { name: 'Verify candidate identity' }] }] });
  expect((await sense(config, 'example', 'ci-times')).sensors[0].data).toMatchObject({ candidate: null });
  read.mockReturnValue({ workflow_runs: [] });
  await sense(config, 'example', 'ci-times');
  config.projects.example.githubReadiness = undefined;
  await sense(config, 'example', 'ci-times');
});

it('accepts the batch identity and reports an observed empty test artifact', async () => {
  const { config, read, tests } = fixture();
  read.mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [{ ...run, head_branch: `i247/batch/${run.head_sha}` }] } : { jobs: [{ steps: [{ name: 'Verify candidate identity' }] }] });
  tests.mockImplementation((_repo, _run, _name, _file, parse) => parse({ final: true, files: [] }));
  expect((await sense(config, 'example', 'ci-times')).sensors[0].data).toMatchObject({ candidate: { run: { sha: run.head_sha }, maxTestMs: null } });
  read.mockImplementation(path => path.includes('/runs?') ? { workflow_runs: [{ ...run, head_branch: `i247/batch/${run.head_sha}` }] } : { jobs: [{ steps: [{ name: 'Verify candidate identity · Batch PR #17 #18' }] }] });
  expect((await sense(config, 'example', 'ci-times')).sensors[0].data).toMatchObject({ candidate: { run: { sha: run.head_sha } } });
});
