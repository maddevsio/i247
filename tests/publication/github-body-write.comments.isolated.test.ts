import { expect, it, vi } from 'vitest';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { writeIssue } from '../../src/publication/github-body-write.js';
import { canonicalState, canonicalText, githubFixture } from '../fixtures/github-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('refuses a concurrent Issue description edit without changing durable ownership or commenting', () => {
  const f = githubFixture();
  f.setState(canonicalState());
  const issue = f.issues.get(8)!;
  const before = { ...issue };
  issue.body += '\nConcurrent human edit.';
  const next = f.state();
  next.version++;
  next.assignment!.active = false;
  const settings = readinessForIssue(f.config.githubReadiness!, 8);
  expect(() => f.run(() => writeIssue('repos/maddevsio/i247/issues/8', before, next, settings))).toThrow('Issue changed before write');
  expect(f.state()).toMatchObject({ version: 1, assignment: { active: true } });
  expect(f.comments.size).toBe(0);
});

it('refuses a stale concurrent writer without touching Issue prose', () => {
  const f = githubFixture();
  f.setState(canonicalState());
  const issue = f.issues.get(8)!;
  const settings = readinessForIssue(f.config.githubReadiness!, 8);
  const draft = f.state();
  draft.version++;
  const save = () => f.run(() => writeIssue('repos/maddevsio/i247/issues/8', issue, draft, settings));
  save();
  expect(save).toThrow('Issue facts changed before persistence');
  expect(issue.body).toBe(canonicalText);
  expect(f.comments.size).toBe(0);
});
