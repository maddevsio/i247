import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { inspectConfig } from './config-inspection.js';
import type { CliContext } from '../cli/cli-input.js';
import { quote } from './process.js';

/** Offer an actionable setup route without changing the target or launching agents. */
export function runHello({ values, output }: CliContext) {
  const path = values.config ?? join(process.cwd(), 'i247.yaml');
  const exists = existsSync(path);
  const inspection = exists ? inspectConfig(path) : undefined;
  const selector = `--config ${quote(path)}`;
  const project = values.project ? ` --project ${quote(values.project)}` : '';
  const mismatch = inspection?.config && values.project && inspection.config.id !== values.project;
  const next = !exists ? `i247 init${project}` : inspection?.next ?? (mismatch
    ? `i247 hello ${selector} --project ${quote(inspection.config!.id)}` : `i247 diagnostics ${selector}${project}`);
  const checked = mismatch ? `Requested project ${values.project} does not match configured project ${inspection!.config!.id}.` : inspection?.problem;
  const steps = [
    'Inspect the target README, build and test commands, repository CI workflows, and product context.',
    exists ? `Inspect ${path}, including profiles, role routing and the CI identity contract.` : `Run i247 init${project} to detect repository and CI facts and create the target configuration after confirmation.`,
    'Verify provider profiles and role routing with the OWNER; run i247 config check.',
    'If thread context observation is needed, identify and verify the local T3 telemetry database, then configure sensors.thread-observation.threadObservation.contextSourcePath for that installation; do not copy another host path.',
    'Prepare a bootstrap PR with the configuration, context and verified build/test and CI contract.',
    'The OWNER decides bootstrap PR merge, scope admission and agent launch; do not infer approval.',
    'After configuration, run i247 diagnostics for current readiness and the first blocker.',
  ];
  output({ steps, next, ...(checked ? { checked } : {}) }, () => `${checked ? `checked: ${checked}\n` : ''}${steps.map((line, index) => `${index + 1}. ${line}`).join('\n')}\nnext: ${next}\n`);
}
