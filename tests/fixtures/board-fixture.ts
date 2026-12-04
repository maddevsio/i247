import * as boardCi from '../../src/board/board-ci.js';
import * as ci from '../../src/ci/ci.js';
import * as ownerGithubBody from '../../src/publication/github-body.js';
import * as ownerDependencyFixture from './dependency-fixture.js';
import * as ownerFixture from './fixture.js';
import * as ownerGithubFixture from './github-fixture.js';
import * as nativeFacts from './native-fixture.js';
import { nativeGithubFixture } from './native-github-fixture.js';
import { boardGraphql } from './board-graphql-fixture.js';
import { execFileSync, type SpawnSyncOptions } from 'node:child_process';
import { createHash } from 'node:crypto';
import { beforeEach, vi } from 'vitest';
import * as mergeObservations from '../../src/board/board-merge-observation.js';
import { githubGraphqlInputSchema, readGithubInput } from './input/github-request.js';
import { issueInstallation } from './github-update/issue-installation.js';
export const boardState = {} as { config: ReturnType<typeof ownerFixture.configuration>; storage: ReturnType<typeof issueInstallation>; issues: object[]; pulls: object[]; calls: string[]; comments: object[]; includeCatalog?: boolean };


vi.mock('node:child_process', async original => {
  const { spawnSync } = await original<typeof import('node:child_process')>();
  return { execFile: vi.fn(() => { throw new Error('Unexpected async subprocess'); }), execFileSync: vi.fn(), spawnSync: vi.fn((command: string, args: readonly string[], options: SpawnSyncOptions) =>
    ['flock', '/usr/bin/perl'].includes(command) ? spawnSync(command, args, options) : undefined) };
});

export const header = ownerDependencyFixture.dependencyHeader;

export const body = header('—');

export function owned(number: number, stage = 0) {
  const state = ownerGithubFixture.canonicalState(number);
  state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(body).digest('hex'), snapshot: body };
  state.assignment!.scope = ['TASK-IMPL'];
  state.assignment!.owner = `implementer-${number}`;
  if (stage > 0) {
    state.progress = { sha: ownerFixture.candidateSha, requirementsHash: state.requirements.hash, role: 'implementer', sessionId: state.assignment!.sessionId,
      assignmentId: state.assignment!.id, operationId: 'result', workCycle: 1, at: ownerGithubFixture.bodyTime, reason: 'Implemented', next: 'Review', trigger: 'CI', evidence: [ownerGithubFixture.taskUrl(number)], slices: [],
      outcomes: [{ id: 'TASK-IMPL', verdict: 'passed', summary: 'Done', evidence: [ownerGithubFixture.taskUrl(number)] }] };
    receipt(state, 'result');
  }
  for (const purpose of ['review', 'acceptance'] as const) {
    if (stage < (purpose === 'review' ? 2 : 3)) continue;
    const role = purpose === 'review' ? 'reviewer' : 'acceptor';
    const scope = [purpose === 'review' ? 'TASK-REVIEW' : 'TASK-ACCEPTANCE'];
    state.decisionAssignments.push({ ...state.assignment!, id: purpose, role, sessionId: role, scope });
    state.decisions.push({ id: purpose, pr: number + 100, assignmentId: purpose, purpose, role, sessionId: role, sha: ownerFixture.candidateSha, requirementsHash: state.requirements.hash,
      workCycle: 1, scope, verdict: 'passed', evidence: [ownerGithubFixture.taskUrl(number)], reason: 'Verified', at: ownerGithubFixture.bodyTime, revokedAt: null });
    receipt(state, purpose);
  }
  return state;
}

export function receipt(state: ownerGithubBody.BodyState, id: string) {
  state.requests.push({ id, digest: 'b'.repeat(64), publication: { pr: Number(state.issue.split('/').at(-1)) + 100, sha: ownerFixture.candidateSha, workCycle: 1, status: 'published', error: null } });
}

export function issue(number: number, state: ownerGithubBody.BodyState | null = null, text: string | null = body, native: 'open' | 'closed' = 'open') {
  if (state) boardState.storage.seed(state, text ?? '');
  return { number, native: nativeFacts.nativeTaskFixture(number), title: `Task ${number}\nTitle`, body: text, html_url: ownerGithubFixture.taskUrl(number), updated_at: ownerGithubFixture.bodyTime, state: native, labels: [{ name: 'ready' }] };
}

export function pull(number: number, draft = false) {
  return { number: number + 100, body: `Closes #${number}`, html_url: `https://github.com/maddevsio/i247/pull/${number + 100}`,
    state: 'open', merged: false, draft, mergeable: true as boolean | null, mergeable_state: 'clean', merge_commit_sha: null, head: { sha: ownerFixture.candidateSha, ref: 'feature' }, user: { login: 'author' } };
}

beforeEach(() => {
  boardState.config = ownerFixture.configuration(); boardState.issues = []; boardState.pulls = []; boardState.calls = []; boardState.comments = []; boardState.includeCatalog = false;
  boardState.storage = issueInstallation(boardState.config);
  vi.spyOn(mergeObservations, 'boardMergeObservations').mockImplementation((settings, pulls, project) => pulls.map(pull => [`${pull.head.sha}:${pull.number}`, { ...ci.ciSnapshot(settings, { sha: pull.head.sha, pr: String(pull.number) }), project }] as const));
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(ownerFixture.nativeCiEvidence());
  vi.spyOn(boardCi, 'boardCi').mockImplementation(settings => ci.ciSnapshot(settings, { sha: ownerFixture.candidateSha }));
  vi.mocked(execFileSync).mockImplementation((_cmd, args, options) => {
    const endpoint = args![1]; boardState.calls.push(endpoint);
    if (endpoint === 'user') return JSON.stringify({ login: boardState.config.githubReadiness!.bodyWriter });
    if (endpoint === 'graphql') {
      const request = readGithubInput(options, githubGraphqlInputSchema);
      const data = request.query.includes('organization(') && !request.query.includes('pullRequests') ? nativeGithubFixture('maddevsio/i247').respond(request.query) : boardGraphql(boardState.issues, boardState.pulls, request.query);
      if (boardState.includeCatalog && request.query.includes('pullRequests')) Object.assign(data, nativeGithubFixture('maddevsio/i247').respond(request.query));
      return JSON.stringify({ data });
    }
    if (/\/issues\/\d+$/.test(endpoint)) return JSON.stringify(boardState.issues.find(row => (row as { number: number }).number === Number(endpoint.split('/').at(-1))));
    if (endpoint.includes('/comments?')) return JSON.stringify(boardState.comments);
    if (endpoint.includes('/issues?')) return JSON.stringify(boardState.issues);
    if (endpoint.includes('/pulls?')) return JSON.stringify(boardState.pulls);
    if (/\/pulls\/\d+$/.test(endpoint)) return JSON.stringify(boardState.pulls.find(p => (p as { number: number }).number === Number(endpoint.split('/').at(-1))));
    throw new Error(`Unexpected write or per-issue read: ${endpoint}`);
  });
});

export function native(number: number) { return (boardState.issues.find(row => (row as { number: number }).number === number) as ReturnType<typeof issue>).native; }
