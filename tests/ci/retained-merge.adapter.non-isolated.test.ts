import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { candidateTitle } from '../../src/ci/ci-identity.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import { abbreviateCommitSha } from '../../src/model/git-identity.js';
import { candidateSha as head, previousSha as base } from '../fixtures/fixture.js';
import { retainedMergeFixture, merge, moved } from '../fixtures/retained-merge.js';

afterEach(() => { vi.restoreAllMocks(); });

// Render the merge-result format arm using the input references in the shipped YAML.
function renderAdapterMergeFormat(expression: string, inputs: Record<string, string>) {
  const match = /inputs\.expected_merge && format\('([^']*)', ([^)]+)\)/.exec(expression);
  if (!match) throw new Error('Missing adapter merge-result format');
  const args = match[2].split(', ').map(reference => {
    const key = reference.replace(/^inputs\./, '');
    if (!Object.hasOwn(inputs, key)) throw new Error(`Unknown adapter input ${reference}`);
    return inputs[key];
  });
  return match[1].replaceAll(/\{(\d+)\}/g, (_, index: string) => args[Number(index)]);
}

function renderAdapterRunName(expression: string, inputs: Record<string, string>) {
  const outer = /^\$\{\{ format\('([^']*)', .+, inputs\.(\w+) == '([^']*)' && '([^']*)' \|\| inputs\.(\w+) && '([^']*)' \|\| '([^']*)'\) \}\}$/.exec(expression);
  if (!outer) throw new Error('Missing adapter run-name format and lane expression');
  const [, format, lane, selected, selectedSuffix, fallback, fallbackSuffix, emptySuffix] = outer;
  const suffix = (inputs[lane] === selected && selectedSuffix) || (inputs[fallback] && fallbackSuffix) || emptySuffix;
  const args = [renderAdapterMergeFormat(expression, inputs), suffix];
  return format.replaceAll(/\{(\d+)\}/g, (_, index: string) => args[Number(index)]);
}

it.each([
  ['ordinary', ' · ordinary'],
  ['candidate', ' · delivery'],
])('observes the shipped adapter run in the %s lane', (runner_lane, suffix) => {
  const workflow = parse(readFileSync(new URL('../../examples/ci/check.yml', import.meta.url), 'utf8')) as {
    'run-name': string;
    jobs: Record<string, { steps: Array<{ name: string; run?: string }> }>;
  };
  const f = retainedMergeFixture();
  const repository = 'example/python-target';
  f.config.githubReadiness!.ciSource!.repository = repository;
  const nativeRead = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => endpoint === `repos/${repository}`
    ? { default_branch: 'main' } : nativeRead(endpoint));
  f.branch.commit.sha = base;
  const inputs = {
    ...candidateTitle(head, 'feature', f.request.pr),
    runner_lane,
    expected_sha: head,
    expected_merge: merge,
    expected_base: base,
    merge_short_sha: abbreviateCommitSha(merge),
    base_short_sha: abbreviateCommitSha(base),
  };
  f.run.display_title = renderAdapterRunName(workflow['run-name'], inputs);
  expect(f.run.display_title).toBe(mergeResultTitle(f.request.pr, merge, head, base) + suffix);
  const [job] = Object.keys(workflow.jobs);
  const steps = workflow.jobs[job].steps;
  expect(steps.at(-2)?.run).toContain('verifyCandidate(process.env');
  expect(steps.at(-1)?.run).toBe('make check');
  f.jobs[0].name = job;
  f.jobs[0].steps = [{ name: renderAdapterMergeFormat(steps.at(-2)!.name, inputs), status: 'completed', conclusion: 'success' }];
  expect(f.observe()).toMatchObject({ status: 'success', reason: 'all_jobs_succeeded', tested_sha: merge });
  f.jobs[0].steps[0].name = renderAdapterMergeFormat(steps.at(-2)!.name, { ...inputs, expected_sha: moved });
  expect(f.observe().status).not.toBe('success');
  f.jobs[0].steps[0].name = renderAdapterMergeFormat(steps.at(-2)!.name, inputs);
  f.jobs[0].conclusion = 'failure';
  expect(f.observe()).toMatchObject({ status: 'failure', reason: 'unsuccessful_conclusion' });
});
