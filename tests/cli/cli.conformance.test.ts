import groups from '../fixtures/conformance/groups.json' with { type: 'json' };
import { readScenarios } from '../fixtures/conformance/data.js';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { binaryVerbs } from '../fixtures/conformance/runner.js';

const scenarios = readScenarios();
describe('built i247 black-box conformance', () => {
  it('has uniquely named scenarios', () => {
    expect(new Set(scenarios.map(s => `${s.verb}: ${s.name}`)).size).toBe(scenarios.length);
  });
  it('covers the executable catalog with success, refusal and publication recovery', () => {
    const verbs = binaryVerbs();
    const publications = JSON.parse(readFileSync('tests/fixtures/conformance/publication-verbs.json', 'utf8')) as string[];
    expect(verbs.length).toBeGreaterThan(0);
    expect(Object.values(groups).flat().sort()).toEqual(verbs);
    expect([...new Set(scenarios.map(s => s.verb))].sort()).toEqual(verbs);
    for (const verb of verbs) {
      for (const kind of ['success', 'refusal', ...(publications.includes(verb) ? ['retry'] : [])]) {
        expect(scenarios.some(s => s.verb === verb && s.kind === kind), `${verb}: ${kind}`).toBe(true);
      }
    }
  });
});
