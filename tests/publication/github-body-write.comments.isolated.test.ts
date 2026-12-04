import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { githubFixture, pendingPublicationState } from '../fixtures/github-fixture.js';
import { actors, previousSha } from '../fixtures/fixture.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { checkpointRecord, renderCommentRecord } from '../../src/publication/github-comment-record.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { issueProtocolState, issueRecordGeneration } from '../../src/publication/github-issue-records.js';
import { writeIssue } from '../../src/publication/github-body-write.js';
import { retirePublications } from '../../src/publication/publication-state.js';
import { requireImplementerSlot } from '../../src/task/task-capacity.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

function fixture() {
  vi.mocked(execFileSync).mockReset();
  const github = githubFixture();
  const settings = readinessForIssue(github.config.githubReadiness!, 8);
  const issue = github.issues.get(8)!;
  const endpoint = `repos/${settings.repository}/issues/8`;
  const migrate = () => migrateIssueRecords(github.config, actors.coordinator, 8, 'comments');
  return { github, settings, issue, endpoint, migrate };
}

it('avoids a no-op POST and refuses a pending write after an explicit storage change', () => {
  const f = fixture();
  f.migrate();
  const before = { ...f.issue };
  const state = issueProtocolState(f.settings, before)!;
  expect(writeIssue(f.endpoint, before, state, f.settings).body).toBe(before.body);
  expect(f.github.comments.get(8)).toHaveLength(1);
  f.issue.body = 'Issue storage was replaced';
  expect(() => writeIssue(f.endpoint, before, state, f.settings)).toThrow('Issue record storage changed');
});

it('reads a newer comment checkpoint and refuses to rewrite it', () => {
  const f = fixture();
  f.migrate();
  const state = issueProtocolState(f.settings, { ...f.issue })!;
  state.schemaVersion++;
  const generation = issueRecordGeneration(f.issue.body)!;
  const record = renderCommentRecord(checkpointRecord(state, generation), '');
  const [comment] = f.github.comments.get(8)! as { id: number; body: string }[];
  f.github.comments.set(8, [{ ...comment, body: record }]);
  expect(() => writeIssue(f.endpoint, f.issue, state, f.settings)).toThrow('metadata written by a newer factory');
  expect(f.github.comments.get(8)).toHaveLength(1);
});

it('retires a pending publication when the PR head changes without patching the description', () => {
  const f = fixture();
  f.github.setState(pendingPublicationState('pending-result'));
  f.migrate();
  const description = f.issue.body;
  f.github.pull.head.sha = previousSha;
  expect(retirePublications(f.settings, 8)).toBe(true);
  expect(issueProtocolState(f.settings, f.issue)?.requests[0].publication?.status).toBe('superseded');
  expect(f.issue.body).toBe(description);
});

it('counts an active comment-backed assignment against shared capacity across templates', () => {
  const f = fixture();
  f.migrate();
  f.issue.labels = [{ name: 'waiting' }];
  f.github.config.tasks.maxActive = 1;
  f.settings.taskSections = ['Результат', 'Контекст', 'Критерии', 'Проверка'];
  expect(() => requireImplementerSlot(f.github.config, f.settings)).toThrow('Implementer slots full');
});
