import { execFileSync } from 'node:child_process';
import { beforeEach, vi } from 'vitest';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerTools from '../../src/tools/tools.js';
import * as ownerFixture from './fixture.js';
import * as ownerGithubFixture from './github-fixture.js';
export const updateState = {} as { f: ReturnType<typeof ownerGithubFixture.githubFixture> };


vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

export const settings = () => ownerPrObservation.readinessForIssue(updateState.f.config.projects.example.githubReadiness!, 8);

export const tool = (actor = ownerFixture.actors.implementer) => ownerTools.createGithubTools(updateState.f.config, actor);

export const update = (input: unknown, actor = ownerFixture.actors.implementer) => ownerTools.callTool(tool(actor), 'github.update', input) as { ready?: boolean; status: string; changed: boolean; version: number };

export const decide = (input: unknown, actor = ownerFixture.actors.acceptor) => ownerTools.callTool(tool(actor), 'github.decision', input) as { ready: boolean; changed: boolean };

export const base = (id: string, action: string) => ({ projectId: 'example', issue: 8, requestId: id, expectedVersion: updateState.f.state().version, action });

export const result = (id = 'own-result') => ({ ...base(id, 'progress'), pr: 17, workCycle: 1, progress: { sha: ownerFixture.candidateSha, reason: 'Own verified result', next: 'Independent scoped review', trigger: 'Reviewer event',
  evidence: [ownerGithubFixture.taskUrl()], slices: [], outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Verified warm/miss paths', evidence: [ownerGithubFixture.taskUrl()] }] } });

export function assign(id = 'accept-assignment', purpose = 'acceptance', requestId = 'assign-'+id) {
  return update({ ...base(requestId, 'assign-decision'), purpose, targetId: id, targetOwner: purpose+'-owner', targetRole: purpose === 'review' ? 'reviewer' : 'acceptor',
    targetSession: purpose === 'review' ? ownerFixture.actors.reviewer.sessionId : ownerFixture.actors.acceptor.sessionId, targetReference: 't3-thread://v2/environment/independent', scope: ['SCOPE'] }, ownerFixture.actors.coordinator);
}

export const decision = (id = 'decision') => ({ ...base(id, 'record'), assignmentId: 'accept-assignment', purpose: 'acceptance', pr: 17, sha: ownerFixture.candidateSha, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [ownerGithubFixture.taskUrl()], reason: 'Own independent acceptance' });

export function unassignedIssue12() {
  updateState.f.config.projects.example.githubReadiness!.taskDefaults = ownerFixture.configuration().projects.example.githubReadiness!.taskDefaults;
  const state = ownerGithubFixture.canonicalState(12);
  state.assignment = null;
  state.binding = null;
  updateState.f.setState(state);
  return state;
}

beforeEach(() => { vi.mocked(execFileSync).mockReset(); updateState.f = ownerGithubFixture.githubFixture(); });

export const actors = ownerFixture.actors;
export const candidateSha = ownerFixture.candidateSha;
export const previousSha = ownerFixture.previousSha;
export const configuration = ownerFixture.configuration;
export const githubFixture = ownerGithubFixture.githubFixture;
export const canonicalState = ownerGithubFixture.canonicalState;
export const canonicalText = ownerGithubFixture.canonicalText;
export const bodyTime = ownerGithubFixture.bodyTime;
export const taskUrl = ownerGithubFixture.taskUrl;
