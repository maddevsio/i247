import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { nativeCiResponse } from '../fixtures/ci-evidence.js';
import { setNativePriority } from '../fixtures/native-fixture.js';
import { assign, configured, data, mergeCalls, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as graphql from '../../src/github/graphql.js';
import { bulkLabels, labelSettings } from '../fixtures/pr-label-fixture.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerCommandReceipt from '../../src/cli/command-receipt.js';
import { githubCore, withGithubCommand } from '../../src/github/process.js';
import * as ownerGithubUpdate from '../../src/task/github-update.js';
import { observePr, readinessForIssue } from '../../src/pr/observation.js';
import * as ownerVerbPublication from '../../src/cli/verb-publication.js';
import * as ownerVerbRefusal from '../../src/model/verb-refusal.js';
import { saveIssueFacts } from '../../src/publication/installation-issue-state.js';
import { githubBodySchema, githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';


it.each([[0, 'deliver with 0 peer PRs'], [1, 'deliver with 1 peer PRs'], [3, 'deliver with 3 peer PRs']] as const)('bounds GitHub transport calls for result, review, decide and delivery (%s other PRs)', (count, scenario) => {
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  verbState.f.ciSpy.mockRestore();
  verbState.f.boardCiSpy.mockRestore();
  verbState.f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Run CI', requiredForDelivery: true });
  const evidence = data.nativeCiEvidence();
  vi.mocked(child.spawnSync).mockReset().mockImplementation((_command, args) => {
    const endpoint = String(args!.filter(value => value !== '--include').at(-1));
    const payload = endpoint.endsWith('/pulls/17') ? verbState.f.pull : nativeCiResponse(endpoint, evidence);
    return { status: 0, stdout: JSON.stringify(payload) } as ReturnType<typeof child.spawnSync>;
  });
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  const writerChecks: number[] = [];
  const measure = (action: () => unknown) => {
    const before = vi.mocked(child.execFileSync).mock.calls.length;
    const spawned = vi.mocked(child.spawnSync).mock.calls.length;
    let line = '';
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(value => { line += String(value); return true; });
    expect(withGithubCommand(() => { action(); })).toBeUndefined();
    stderr.mockRestore();
    const calls = vi.mocked(child.execFileSync).mock.calls.slice(before).filter(call => call[0] === 'gh');
    writerChecks.push(calls.filter(call => call[1]?.[1] === 'user').length);
    for (const [index, call] of calls.entries()) {
      if (call[1]?.[1] === 'graphql' || !call[1]?.includes('PATCH') && !call[1]?.includes('POST')) continue;
      const next = calls[index + 1];
      expect(next[1]?.[0]).toBe('api');
      expect(next[1]?.[1]).toMatch(new RegExp('^' + call[1][1]));
      expect(next[1]).not.toContain('PATCH');
      expect(next[1]).not.toContain('POST');
    }
    expect(verbState.f.state().requests.every(receipt => receipt.command?.finishedAt && receipt.command.exit === 0)).toBe(true);
    const total = calls.length + vi.mocked(child.spawnSync).mock.calls.length - spawned;
    expect(line).toContain(`github calls: ${total}`);
    return total;
  };
  measure(() => assertBudget('publish result', () => run('task-impl', { pr: 17, summary: 'Done' })));
  assign();
  measure(() => assertBudget('publish review', () => review()));
  assign('acceptor');
  measure(() => assertBudget('publish acceptance', () => run('decide', { pr: 17, verdict: 'accept', notes: '## Checked\nAll criteria verified' }, data.actors.acceptor)));
  verbState.f.pull.draft = false;
  verbState.f.config.githubReadiness!.stateLabels = labelSettings().stateLabels;
  verbState.f.pull.labels = [{ name: 'state:ready-to-deliver' }];
  const peers = bulkLabels(count, state => saveIssueFacts(state, 0, verbState.f.config));
  const refreshCalls = observeLabelRefresh(peers);
  measure(() => assertBudget(scenario, () => run('deliver', { pr: 17 }, data.actors.coordinator)));
  expect(refreshCalls).toHaveLength(count ? 2 : 1);

  expect(writerChecks.slice(1, 3)).toEqual([1, 1]);
});


it('reads back a standalone decision comment without a command observation', () => {
  const settings = { ...readinessForIssue(verbState.f.config.githubReadiness!, 8), installation: undefined };
  ownerVerbPublication.publishReviewComment(settings, 17, data.candidateSha, 'approve', 'Independent evidence', 'standalone');
  expect(verbState.comments).toHaveLength(1);
});


function prepareDecisionTransport() {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign();
  return vi.mocked(child.execFileSync).getMockImplementation()!;
}


it('retires receipts for another PR while reusing the current candidate observation', () => {
  const transport = prepareDecisionTransport();
  const otherPull = { ...verbState.f.pull, number: 18 };
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (!String(args?.[1]).endsWith('/pulls/18')) return transport(command, args, options);
    if (args?.includes('PATCH')) otherPull.body = readGithubInput(options, githubBodySchema).body;
    return JSON.stringify(otherPull);
  });
  const seed = () => {
    const state = verbState.f.state();
    state.requests.push({ id: 'other-pr-' + state.requests.length, digest: 'a'.repeat(64), publication: { pr: 18, sha: data.previousSha, workCycle: 1, status: 'pending', error: null } });
    verbState.f.setState(state);
  };
  seed();
  review();
  expect(verbState.f.state().requests.find(r => r.id.startsWith('other-pr-'))!.publication!.status).toBe('superseded');
  seed();
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  const state = verbState.f.state();
  ownerGithubUpdate.recordGithubDecision(verbState.f.config, data.actors.reviewer, { projectId: 'example', issue: 8, requestId: 'other-decision', expectedVersion: state.version,
    action: 'record', assignmentId: state.decisionAssignments[0].id, purpose: 'review', pr: 18, sha: data.candidateSha, workCycle: 1, scope: state.decisionAssignments[0].scope,
    verdict: 'passed', evidence: [verbState.f.pull.html_url], reason: 'Independent other candidate' },
  { ci: new Map(), briefs: new Map(), candidate: observePr(settings, 17) });
  expect(verbState.f.state().requests.filter(r => r.id.startsWith('other-pr-')).every(r => r.publication!.status === 'superseded')).toBe(true);
});


it('finishes a persisted decision start with exit 2 when publication refuses', () => {
  const transport = prepareDecisionTransport();
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.[1]?.endsWith('/issues/17/comments') && args.includes('POST')) {
      throw new ownerVerbRefusal.VerbRefusal('Decision comment refused');
    }
    return transport(command, args, options);
  });
  expect(() => review()).toThrow('Decision comment refused');
  const receipt = verbState.f.state().requests.findLast(r => r.command?.verb === 'review')!;
  expect(receipt.command).toMatchObject({ finishedAt: asymmetric.any(String), exit: 2 });
});


it('refuses assignment during another actor command, shows stale recovery and permits finished history', () => {
  const state = verbState.f.state();
  const receipt = ownerCommandReceipt.commandReceipt(data.actors.implementer, { verb: 'task-start', issue: 8, pr: null, head: null, alias: 'implementer-8', recovery: 'Repeat original task-start' }, {}, new Date(Date.now() - 31 * 60 * 1000).toISOString());
  state.requests.push(receipt); verbState.f.setState(state);
  expect(() => assign()).toThrow('stale: Repeat original task-start');
  receipt.command!.finishedAt = new Date().toISOString(); receipt.command!.exit = 0; verbState.f.setState(state);
  expect(assign().alias).toBe('reviewer-8');
});


it('assigns a task with an authored description and no Issue BODY receipt', () => {
  const body = verbState.f.issues.get(8)!.body;
  expect(assign().alias).toBe('reviewer-8');
  expect(verbState.f.issues.get(8)!.body).toBe(body);
});


it('enforces project NOTES overrides on meaning-only and raw decision commands before GitHub access', () => {
  configured(); assign();
  verbState.f.config.policy.decisionNotesCharacters = 8;
  vi.mocked(child.execFileSync).mockClear();
  expect(() => run('review', { pr: 17, verdict: 'approve', notes: '123456789' }, data.actors.reviewer)).toThrow('NOTES limit is 8');
  expect(vi.mocked(child.execFileSync)).not.toHaveBeenCalled();
  expect(() => ownerGithubUpdate.recordGithubDecision(verbState.f.config, data.actors.reviewer, { projectId: 'example', issue: 8, expectedVersion: verbState.f.state().version,
    requestId: 'bounded-notes', action: 'record', assignmentId: verbState.f.state().decisionAssignments.at(-1)!.id, purpose: 'review',
    pr: 17, sha: data.candidateSha, workCycle: 1, scope: ['REVIEW'], verdict: 'passed', evidence: ['https://example.com'], reason: '123456789' })).toThrow('NOTES limit is 8');
  expect(vi.mocked(child.execFileSync)).not.toHaveBeenCalled();
});


it('accepts configured NOTES above the historical default and preserves evidence through the normal publisher', () => {
  configured(); assign();
  verbState.f.config.policy.decisionNotesCharacters = 17000;
  const notes = 'x'.repeat(17000);
  run('review', { pr: 17, verdict: 'approve', notes }, data.actors.reviewer);
  expect(verbState.comments.at(-1)!.body).toContain(notes);
  expect(verbState.f.state().decisions.at(-1)!.reason).toBe('Decision evidence on the pull request');
});


it('names conflicts explicitly when refusing delivery before merge or closure', () => {
  Object.assign(verbState.f.pull, { mergeable: false, mergeable_state: 'dirty' });
  run('task-impl', { pr: 17, summary: 'Candidate with conflict' });
  verbState.f.pull.draft = false;
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('⚠ conflicts with main');
  expect(verbState.f.pull.merged).toBe(false);
  expect(verbState.f.issues.get(8)!.state).toBe('open');
});


it('refuses ordinary delivery while multiple blocking tasks are open and admits peers and reserve use', () => {
  verbState.f.config.priorities = [{ name: 'critical', rank: 100, blocksOtherDeliveries: true, useCapacityReserve: true }, 'high'];
  for (const number of [11, 12]) setNativePriority(verbState.f.native.issues.get(number)!, 'Urgent');
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => String(args?.[1]).includes('/issues?state=open') && !String(args?.[1]).includes('labels=')
    ? JSON.stringify([...verbState.f.issues.values()].filter(issue => issue.state === 'open')) : transport(command, args, options));
  run('task-impl', { pr: 17, summary: 'Done' }); verbState.f.pull.draft = false;
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Delivery blocked by priority: #11, #12');
  expect(mergeCalls()).toHaveLength(0);
  verbState.f.issues.get(11)!.state = 'closed';
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Delivery blocked by priority: #12');
  setNativePriority(verbState.f.native.issues.get(12)!, 'High');
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true });
});


it('allows two blocking peers to deliver independently and spend the reserve', () => {
  verbState.f.config.priorities = [{ name: 'critical', blocksOtherDeliveries: true, useCapacityReserve: true }];
  setNativePriority(verbState.f.native.issues.get(8)!, 'Urgent');
  setNativePriority(verbState.f.native.issues.get(11)!, 'Urgent');
  vi.mocked(githubCore).mockReturnValue({ remaining: 1, limit: 5000, resets_at: '2026-11-12T14:33:00Z' });
  expect(() => assign()).not.toThrow();
  run('task-impl', { pr: 17, summary: 'Critical done' }); verbState.f.pull.draft = false;
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true });
});

function observeLabelRefresh(peers: ReturnType<typeof bulkLabels>) {
  const real = vi.mocked(child.execFileSync).getMockImplementation()!;
  const refreshCalls: string[] = [];
  vi.mocked(child.execFileSync).mockImplementation((...args) => {
    const endpoint = String(args[1]?.[1]);
    if (endpoint === 'graphql') {
      const query = readGithubInput(args[2]!, githubGraphqlInputSchema).query;
      if (!query.includes('pullRequests(first:100,states:OPEN)') && !query.includes('addLabelsToLabelable') && !query.includes('removeLabelsFromLabelable')) return real(...args);
      refreshCalls.push(endpoint);
      if (query.startsWith('query')) {
        expect(query).toContain('pullRequests(first:100,states:OPEN)');
        expect(query).toContain('labels(first:10)');
        expect(query.match(/pageInfo\{hasNextPage\}/g)).toHaveLength(2);
        const limits = Array.from(String(query).matchAll(/first:(\d+)/g), match => Number(match[1]));
        expect(limits).toEqual([100, 1, 10]);
        // GitHub's primary-cost estimate counts connection requests: one PR connection plus one
        // labels and one closing issues connection per PR, normalized by 100.
        expect(Math.max(1, Math.round((1 + 2 * limits[0]!) / 100))).toBeLessThanOrEqual(2);
        expect(limits[0]! * (1 + limits[1]! + limits[2]!)).toBeLessThanOrEqual(1200);
      }
      return JSON.stringify({ data: query.startsWith('query') ? { ...peers, rateLimit: { cost: 2 } } : {} });
    }
    return real(...args);
  });
  return refreshCalls;
}

it('rejects assigning a non-worker to a new issue without manufacturing completion metadata', () => {
  const body = '## New task\n';
  verbState.f.issues.get(11)!.body = body;
  expect(() => run('task-assign', { issue: 11, targetRole: 'coordinator', targetSession: 'other-coordinator' }, data.actors.coordinator)).toThrow('Forbidden: work.submit');
  expect(verbState.f.issues.get(11)!.body).toBe(body);
  expect(verbState.f.calls.some(call => call.patch)).toBe(false);
});
