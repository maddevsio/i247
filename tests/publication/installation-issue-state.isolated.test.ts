import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { coreStore } from '../../src/config/state/core-store.js';
import { parseIssueEvent } from '../../src/publication/github-issue-event.js';
import { issueCreation, readIssueFacts, saveIssueCreation, saveIssueFacts } from '../../src/publication/installation-issue-state.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { githubFixture } from '../fixtures/github-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('retains the report for interrupted publication and drops prose confirmed on the same PR head', () => {
  const f = githubFixture();
  const issue = f.issues.get(8)!;
  const body = issue.body;
  const state = f.state();
  state.assignment!.scope.push('LOCAL');
  f.setState(state, body);
  f.config.githubReadiness!.taskDefaults!.outcomes.push({
    id: 'LOCAL', source: 'result', meaning: 'Separate scoped evidence', next: 'Check evidence', requiredForDelivery: false,
  });
  const reason = 'The exact candidate handles repeat submissions.';
  const notes = 'The retry restored the original output.';
  const localSummary = 'Independent instrumentation confirmed the owner did not change.';
  const progress = { sha: candidateSha, reason, notes, next: 'Review', trigger: 'Candidate', evidence: [], slices: [],
    outcomes: [
      { id: 'SCOPE', verdict: 'passed', summary: notes, evidence: [f.pull.html_url] },
      { id: 'LOCAL', verdict: 'passed', summary: localSummary, evidence: [f.pull.html_url] },
    ] };
  const request = { projectId: f.config.id, issue: 8, requestId: 'controlled-result', expectedVersion: state.version, action: 'progress', pr: 17, workCycle: 1, progress };
  const publish = (input: unknown, date: string) => updateGithubTask(f.config, actors.implementer, input, () => new Date(date));
  const readStored = () => coreStore(f.config).read()!.issueFacts![issue.html_url];
  const startedAt = '2026-11-11T00:00:00.000Z';
  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/pulls/17')) throw new Error('Controlled PR response interrupted');
  });
  expect(() => publish(request, startedAt)).toThrow('Publication pending:');
  const interrupted = readStored();
  expect(interrupted).toHaveProperty('progress', expect.objectContaining({ reason, notes, outcomes: [expect.objectContaining({ summary: notes }), expect.objectContaining({ summary: localSummary })] }));
  expect(interrupted).toMatchObject({ requests: [{ publication: { status: 'pending' }, command: { finishedAt: null } }] });
  expect(f.comments.get(8)).toBeUndefined();

  f.afterWrite(undefined);
  expect(publish(request, '2026-11-11T00:30:00Z')).toMatchObject({ status: 'published' });
  const completed = readStored();
  expect(completed).not.toHaveProperty('progress.reason');
  expect(completed).not.toHaveProperty('progress.notes');
  expect(completed).not.toHaveProperty(['progress', 'outcomes', '0', 'summary']);
  expect(completed).toHaveProperty(['progress', 'outcomes', '1', 'summary'], localSummary);
  expect(completed).toMatchObject({ requests: [{ publication: { status: 'published' }, command: { exit: 0 } }] });
  expect(JSON.stringify(completed)).not.toContain(notes);
  expect(f.pull.body).toContain(notes);
  expect(f.pull.body).toContain(reason);
  const comments = f.comments.get(8) as { body: string }[];
  expect(comments.map(comment => parseIssueEvent(comment.body)?.event)).toEqual(['ready_for_review']);
  expect(issue.body).toBe(body);

  publish({ ...request, requestId: 'repeated-result', expectedVersion: f.state().version, progress: { ...progress, next: 'Await review' } }, '2026-11-11T01:00:00Z');
  expect(f.state().execution?.progressedAt).toBe(startedAt);
  expect(comments).toHaveLength(1);
  const evidencePath = process.env.I247_ISSUE_FACT_SAMPLES;
  if (evidencePath) writeFileSync(evidencePath, JSON.stringify({ interrupted, completed, confirmedPrBody: f.pull.body }, null, 2) + '\n');
});

it('rejects foreign issue identities and refuses publication through an uninitialized installation', () => {
  const f = githubFixture();
  const issue = f.issues.get(8)!;
  const facts = f.state();
  const other = { ...issue, html_url: 'https://github.com/another/project/issues/8' };
  expect(() => readIssueFacts(other, undefined, f.config)).toThrow('Issue identity does not belong');
  const temporary = temporaryDirectory('missing-issue-installation-');
  try {
    const config = { ...f.config, state: { ...f.config.state, directory: temporary.path } };
    expect(() => saveIssueFacts(facts, facts.version, config)).toThrow('Initialize or recover the configured issue state installation');
    expect(() => saveIssueCreation(config, 'uninitialized-attempt', null)).toThrow('Initialize or recover the configured issue state installation');
    expect(coreStore(config).read()).toBeUndefined();
    expect(readIssueFacts(issue, undefined, f.config)).toEqual(facts);
  } finally { temporary.remove(); }
});

it('refuses to reuse a reserved creation or rebind its verified issue number', () => {
  const { config } = githubFixture();
  const requestId = 'original-create';
  expect(() => issueCreation({ ...config, githubReadiness: undefined }, requestId)).toThrow('Issue state requires the configured installation');
  saveIssueCreation(config, requestId, null);
  expect(() => saveIssueCreation(config, requestId, null)).toThrow('Issue creation already attempted');
  saveIssueCreation(config, requestId, 12);
  expect(() => saveIssueCreation(config, requestId, 13)).toThrow('Issue creation already attempted');
  expect(issueCreation(config, requestId)).toMatchObject({ issue: 12 });
});
