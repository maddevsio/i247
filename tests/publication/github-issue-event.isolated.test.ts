import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { parseIssueEvent, publishIssueEvent, type IssueEvent } from '../../src/publication/github-issue-event.js';
import { candidateSha } from '../fixtures/fixture.js';
import { githubFixture } from '../fixtures/github-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const sha256 = 'c'.repeat(64);
const base = { v: 1, id: 'logical-event' } as const;
const events: IssueEvent[] = [
  { ...base, event: 'assigned', data: { owner: 'imp-8', revision: { sha256, editId: 'édition--><tag>' } } },
  { ...base, event: 'released', data: { assignmentEventId: 'first' } },
  { ...base, event: 'reconciled', data: { from: { sha256 }, to: { sha256: 'd'.repeat(64) } } },
  { ...base, event: 'ready_for_review', data: { pr: 17, head: candidateSha } },
  { ...base, event: 'changes_requested', data: { pr: 17, head: candidateSha, decision: { commentId: 7421159079 } } },
  { ...base, event: 'approved', data: { pr: 17, head: candidateSha, decision: { reviewId: 19 } } },
  { ...base, event: 'blocked' },
  { ...base, event: 'delivered', data: { pr: 17 } },
];

function transport() {
  vi.mocked(execFileSync).mockReset();
  const fixture = githubFixture();
  const settings = readinessForIssue(fixture.config.githubReadiness!, 8);
  const comments = () => fixture.comments.get(8) as { body: string; id: number; html_url: string; user: { login: string } }[];
  return { fixture, settings, comments };
}

it.each(events)('posts $event as visible Markdown and plain JSON on the first write', event => {
  const { fixture, settings, comments } = transport();
  const markdown = `[Task #8](${fixture.issues.get(8)!.html_url}) · ${event.event}`;
  publishIssueEvent(settings, event, markdown);
  const [{ body }] = comments();
  const [visible, marker] = body.split('\n\n');
  expect(visible).toBe(markdown);
  expect(marker.match(/-->/g)).toEqual(['-->']);
  expect(marker).toContain('"v":1');
  expect(parseIssueEvent(body)).toEqual(event);
});

it('recovers a lost POST response by finding the same trusted event and leaves one card', () => {
  const { fixture, settings, comments } = transport();
  const event = events[3];
  const submit = () => publishIssueEvent(settings, event, 'PR #17 is ready for review.');
  fixture.afterWrite(endpoint => { if (endpoint.endsWith('/comments')) throw new Error('Lost response'); });
  expect(submit).toThrow('Lost response');
  fixture.afterWrite();
  expect(submit()).toBe(comments()[0].html_url);
  expect(comments()).toHaveLength(1);
  expect(parseIssueEvent(comments()[0].body)?.id).toBe(event.id);
});

it('refuses empty or conflicting notices and does not adopt another author’s card', () => {
  const { fixture, settings, comments } = transport();
  const event = events[7];
  expect(() => publishIssueEvent(settings, event, ' ')).toThrow('visible Markdown');
  fixture.comments.set(8, [{ id: 17, html_url: fixture.issues.get(8)!.html_url, user: { login: 'stranger' },
    body: 'Untrusted notice\n\n<!-- i247:event {"v":1,"event":"delivered","id":"logical-event","data":{"pr":17}} -->' }]);
  expect(publishIssueEvent(settings, event, 'PR #17 delivered.')).not.toBe(comments()[0].html_url);
  expect(() => publishIssueEvent(settings, { ...base, event: 'delivered', data: { pr: 19 } }, 'PR #19 delivered.')).toThrow('Conflicting Issue event');
  expect(comments()).toHaveLength(2);
});
