import { conformanceGroup } from '../fixtures/conformance/group-tests.js';
import { readScenarios } from '../fixtures/conformance/data.js';
import { runScenario } from '../fixtures/conformance/runner.js';
import { it } from 'vitest';

conformanceGroup('observations');

it('discovers an added optional operational value without editing expectations', async () => {
  const scenario = structuredClone(readScenarios().find(entry => entry.verb === 'config' && entry.kind === 'success')!);
  const config = scenario.files!['config.json'] as { projects: { example: Record<string, unknown> } };
  config.projects.example.supervisor = { threadId: 'new-optional-thread' };
  await runScenario(scenario);
}, 60000);
