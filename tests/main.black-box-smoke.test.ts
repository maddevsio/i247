import { availableParallelism } from 'node:os';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { commandCatalog } from '../src/cli/command-catalog.js';
import { readScenarios } from './fixtures/conformance/data.js';
import { binaryVerbs, runScenario } from './fixtures/conformance/runner.js';
import { schemas } from './fixtures/conformance/registry.js';
import { temporaryDirectory } from './fixtures/temp-directory.js';

const host = temporaryDirectory('smoke-host-path-');
const reached = join(host.path, 'reached');
beforeAll(() => {
  for (const command of ['codex', 'claude', 't3']) {
    writeFileSync(join(host.path, command), '#!/bin/sh\necho reached >> "${0%/*}/reached"\nexit 99\n', { mode: 0o755 });
  }
  vi.stubEnv('PATH', `${host.path}:${process.env.PATH}`);
});
afterAll(() => {
  try { expect(existsSync(reached), 'host provider CLI must never run').toBe(false); }
  finally { vi.unstubAllEnvs(); host.remove(); }
});

// CI and capacity recordings include the workflow-wide occupancy report reads.
it('runs each recorded verb once and validates success, response schema and recorded requests', async () => {
  const started = performance.now();
  const successes = readScenarios().filter(scenario => scenario.kind === 'success');
  const verbs = binaryVerbs();
  expect(verbs).toEqual(commandCatalog.map(command => command.name).sort());
  const recorded = successes.map(scenario => scenario.verb).sort();
  expect(new Set(recorded).size).toBe(recorded.length);
  expect(Object.keys(schemas).sort()).toEqual(recorded);
  for (const verb of recorded) expect(verbs).toContain(verb);
  const queue = [...successes];
  const executed: string[] = [];
  const durations: Record<string, number> = {};
  const worker = async () => {
    for (let scenario = queue.shift(); scenario; scenario = queue.shift()) {
      executed.push(`${scenario.verb} / ${scenario.name}`);
      const before = performance.now();
      const schema = schemas[scenario.verb as keyof typeof schemas] as Parameters<typeof z.fromJSONSchema>[0];
      await runScenario(scenario, z.fromJSONSchema(schema));
      durations[scenario.verb] = Math.round(performance.now() - before);
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(6, availableParallelism() * 3) }, worker));
  process.stdout.write(`${JSON.stringify({ conformance_smoke_ms: Math.round(performance.now() - started), durations_ms: durations, scenarios: executed })}\n`);
  const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
  if (errors.length) throw new AggregateError(errors, 'Built-verb smoke failed');
}, 120000);

it.each(readScenarios().filter(scenario => ['deliver', 'deliver-queue'].includes(scenario.verb) && scenario.kind === 'retry'))('replays built delivery retry: $verb / $name', scenario => runScenario(scenario), 60000);
