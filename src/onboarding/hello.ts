import { configCommandFlag } from '../config/config-source.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { discoverConfig } from '../config/config-discovery.js';
import { inspectConfig } from './config-inspection.js';
import type { CliContext } from '../cli/cli-input.js';

/** Offer an actionable setup route without changing the target or launching agents. */
export function runHello({ values, output }: CliContext) {
  const path = values.config ?? discoverConfig() ?? join(process.cwd(), 'i247.yaml');
  const exists = existsSync(path);
  const inspection = exists ? inspectConfig(path) : undefined;
  const selector = configCommandFlag(exists ? path : undefined);
  const next = exists ? inspection?.next ?? `i247 diagnostics${selector}` : 'i247 init';
  const checked = inspection?.problem;
  const steps = [
    'Inspect the target README, build and test commands, repository CI workflows, and product context.',
    'Read existing AGENTS.md, CLAUDE.md and scoped agent instructions. Resolve conflicts with the OWNER before launch, including restrictions on assigned pushes, publication or guarded merges.',
    exists ? `Inspect ${path}, including profiles, role routing and the CI identity contract.` : `Run i247 init to detect repository and CI facts and create the target configuration after confirmation.`,
    `Verify provider profiles and role routing with the OWNER; run i247 config check${selector}.`,
    'If thread context observation is needed, identify and verify the local T3 telemetry database, then configure sensors.thread-observation.threadObservation.contextSourcePath for that installation; do not copy another host path.',
    'Prepare a bootstrap PR with the configuration, context and verified build/test and CI contract.',
    'The OWNER decides bootstrap PR merge, scope admission and agent launch; do not infer approval.',
    `After configuration, run i247 diagnostics${selector} for current readiness and the first blocker.`,
  ];
  output({ steps, next, ...(checked ? { checked } : {}) }, () => `${checked ? `checked: ${checked}\n` : ''}${steps.map((line, index) => `${index + 1}. ${line}`).join('\n')}\nnext: ${next}\n`);
}
