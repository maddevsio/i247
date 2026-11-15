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
