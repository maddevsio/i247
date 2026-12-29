import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { readinessForIssue } from '../../src/pr/observation.js';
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
  const terminator = '-->';
  expect(marker.endsWith(terminator)).toBe(true);
  expect(marker.indexOf(terminator)).toBe(marker.lastIndexOf(terminator));
  expect(marker).not.toContain('--!>');
  expect(marker).toContain('"v":1');
  expect(parseIssueEvent(body)).toEqual(event);
});

it.each(['lost response', 'changed readback'])('reuses a trusted event after a %s without adding another card', failure => {
  const { fixture, settings, comments } = transport();
  const event = events[7];
  const submit = () => publishIssueEvent(settings, event, 'PR #17 delivered.');
  fixture.afterWrite(endpoint => {
    if (!endpoint.endsWith('/comments')) return;
    if (failure === 'lost response') throw new Error('Lost response');
    const current = comments()[0];
    fixture.comments.set(8, [{ ...current, body: current.body.replace('PR #17 delivered.', 'PR #17 delivered and verified.') }]);
  });
  expect(submit).toThrow(failure === 'lost response' ? 'Lost response' : 'Issue event readback mismatch');
  fixture.afterWrite();
  expect(submit()).toBe(comments()[0].html_url);
  expect(comments()).toHaveLength(1);
  expect(parseIssueEvent(comments()[0].body)).toEqual(event);
  if (failure === 'changed readback') expect(comments()[0].body).toContain('PR #17 delivered and verified.');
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

it('preserves historical comments and refuses an unterminated marker from the configured writer', () => {
  const { fixture, settings, comments } = transport();
  const historical = 'Prior work and evidence';
  const malformed = 'Accepted decision\n\n<!-- i247:event {"v":1}';
  const original = [historical, malformed].map((body, index) => ({ id: index + 1, body,
    html_url: `${fixture.issues.get(8)!.html_url}#issuecomment-${index + 1}`, user: { login: settings.bodyWriter } }));
  fixture.comments.set(8, original);
  expect(parseIssueEvent(historical)).toBeNull();
  expect(() => publishIssueEvent(settings, events[7], 'PR #17 delivered.')).toThrow('Malformed i247 Issue event marker');
  expect(comments()).toEqual(original);
});
