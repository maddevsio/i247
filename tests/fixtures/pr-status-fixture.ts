import { githubBodyInputSchema, readGithubInput } from './input/github-request.js';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeEach, vi } from 'vitest';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';
import * as ownerFixture from './fixture.js';
export const prState = {} as { current: ReturnType<typeof pull>; checks: ReturnType<typeof check>[]; reviews: ReturnType<typeof review>[]; writes: string[] };

export const fixtureFile = ownerFixture.fixtureConfigFile();

afterAll(fixtureFile.remove);


vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));


const prUrl = 'https://github.com/maddevsio/i247/pull/16';

export const example = () => ownerPrObservation.readinessForIssue(ownerFixture.configuration().githubReadiness!, 8);

export function pull(body: string | null = 'Human introduction.\n\nClosing notes.\n') {
  return { base: { sha: ownerFixture.previousSha, ref: 'main' }, draft: true, state: 'open', merged: false, mergeable: true as boolean | null, mergeable_state: 'clean', merge_commit_sha: null, number: 16, body, html_url: prUrl, head: { sha: ownerFixture.candidateSha }, user: { login: 'writer' } };
}

export function check(id = 1, name = 'check', status = 'completed', conclusion: string | null = 'success', revision = ownerFixture.candidateSha) {
  return { id, name, app: { slug: 'github-actions' }, head_sha: revision, status, conclusion, html_url: `${prUrl}/checks?check_run_id=${id}` };
}

export function review(id: number, state: string, login = 'reviewer', revision = ownerFixture.candidateSha) {
  return { id, state, user: { login }, commit_id: revision, html_url: `${prUrl}#pullrequestreview-${id}` };
}

export function install() {
  vi.mocked(execFileSync).mockImplementation((_cmd, args, options) => {
    const endpoint = args![1];
    if (endpoint === 'repos/maddevsio/i247') return JSON.stringify({ default_branch: 'main' });
    if (endpoint.includes('/branches/')) return JSON.stringify({ commit: { sha: ownerFixture.previousSha } });
    if (endpoint.includes('/compare/')) return JSON.stringify({ behind_by: 0 });
    if (endpoint === 'user') return JSON.stringify({ login: 'blitz-1306' });
    if (args!.includes('PATCH')) {
      const body = readGithubInput(options, githubBodyInputSchema).body;
      prState.writes.push(body);
      prState.current.body = body;
      return '{}';
    }
    if (endpoint.includes('/check-runs')) return JSON.stringify({ total_count: prState.checks.length, check_runs: prState.checks });
    if (endpoint.includes('/issues/')) return JSON.stringify({ body: null, html_url: 'https://github.com/maddevsio/i247/issues/8' });
    if (endpoint.includes('/reviews')) return JSON.stringify(prState.reviews);
    return JSON.stringify(prState.current);
  });
}

beforeEach(() => {
  prState.current = pull(); prState.checks = [check()]; prState.reviews = []; prState.writes = [];
  vi.mocked(execFileSync).mockReset(); install();
});


export function status(config: ownerPrObservation.ReadinessConfig = example()) {
  return ownerPrStatus.prStatus(config, ownerPrObservation.observePr(config, 16));
}

export const candidateSha = ownerFixture.candidateSha;
export const previousSha = ownerFixture.previousSha;
