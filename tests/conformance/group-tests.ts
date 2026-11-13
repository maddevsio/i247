import { afterAll, describe, it } from 'vitest';
import { readScenarios } from './data.js';
import { runScenario } from './runner.js';
import groups from './groups.json' with { type: 'json' };

export function conformanceGroup(group: keyof typeof groups) {
  const verbs: readonly string[] = groups[group];
  const scenarios = readScenarios().filter(scenario => verbs.includes(scenario.verb));
  describe(`built i247 / ${group}`, () => {
    const started = performance.now();
    const executed: string[] = [];
    afterAll(() => process.stdout.write(`${JSON.stringify({ conformance: group, duration_ms: Math.round(performance.now() - started),
      scenarios: executed })}\n`));
    it.each(scenarios)('$verb / $kind / $name', scenario => {
      executed.push(`${scenario.verb} / ${scenario.kind} / ${scenario.name}`);
      return runScenario(scenario);
    }, 60000);
  });
}
