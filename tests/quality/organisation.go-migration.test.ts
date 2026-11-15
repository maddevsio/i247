import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

type Draft = { id: string; wave: number; depends: string[]; ownedPaths: string[]; verbs: string[] };
const { issues } = JSON.parse(readFileSync('docs/go-migration-issues.json', 'utf8')) as { issues: Draft[] };

it('gives every migration wave disjoint literal file or directory ownership', () => {
  expect(new Set(issues.map(issue => issue.id)).size).toBe(issues.length);
  for (const [index, issue] of issues.entries()) {
    expect(issue.ownedPaths.length).toBeGreaterThan(0);
    for (const peer of issues.slice(index + 1).filter(peer => peer.wave === issue.wave)) {
      for (const left of issue.ownedPaths) {
        for (const right of peer.ownedPaths) {
          const overlap = left === right || (left.endsWith('/') && right.startsWith(left))
            || (right.endsWith('/') && left.startsWith(right));
          expect(overlap, `${issue.id}/${peer.id}: ${left} overlaps ${right}`).toBe(false);
        }
      }
    }
  }
});

it('derives waves from existing lower-level dependencies and owns every catalog verb once', () => {
  for (const issue of issues) {
    const prerequisites = issue.depends.map(id => issues.find(candidate => candidate.id === id)!);
    expect(prerequisites.every(parent => parent && parent.wave < issue.wave)).toBe(true);
    expect(issue.wave).toBe(issue.depends.length ? 1 + Math.max(...prerequisites.map(parent => parent.wave)) : 0);
  }
  const verbs = issues.flatMap(issue => issue.verbs).sort();
  const catalog = readdirSync('src/commands', { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  expect(verbs).toEqual(catalog);
});

it('places existing #623 last after #536 without duplicating its task-new request', () => {
  const batch = JSON.parse(readFileSync('docs/go-migration-issues.json', 'utf8'));
  expect(batch.completion).toMatchObject({ issue: 536, wave: 8, depends: issues.map(issue => issue.id) });
  expect(batch.completion.wave).toBe(1 + Math.max(...issues.map(issue => issue.wave)));
  expect(batch.finalWave).toMatchObject({ issue: 623, wave: 9, depends: [536, ...issues.map(issue => issue.id)], absorbs: [589] });
  expect(batch.finalWave.wave).toBe(batch.completion.wave + 1);
  expect(issues).toHaveLength(15);
});
