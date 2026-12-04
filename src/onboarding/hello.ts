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
    'Inspect the target default branch, README, product context, AGENTS.md, CLAUDE.md and scoped instructions. Read the existing build and test commands, workflows and branch protection or rulesets. Preserve the target instructions and delivery rules, including restrictions on pushes, publication and guarded merges.',
    'Inspect existing task labels and native task fields/types, role routing and available provider profiles. Reuse verified settings, including the task driver. If i247 and the project need distinct label meanings, propose namespaced i247 labels and preserve existing labels.',
    'Match required checks to the workflow jobs that report them. For conditional jobs, verify that the required aggregate checks all required outcomes and fails on a required failure. Use the verified aggregate as the required job when repository policy requires only that check.',
    'Verify the workflow dispatch inputs, exact-candidate identity and required gate on that candidate. If the contract is missing, propose the smallest compatible workflow patch that preserves the existing triggers, jobs and checks. Keep inferred values and unobserved checks marked unverified.',
    exists ? `Inspect ${path} and reuse settings that pass these checks.` : 'Use i247 init as a draft in a local working copy. Treat the detected workflow, job list and template defaults as suggestions and reconcile them against the verified target settings before proposing changes.',
    `Run the existing local quality gate and i247 config check${selector}. When a preflight refuses, reproduce the refusal, inspect the relevant file or path and retry after the smallest reversible fix. Record the verification and continue unaffected setup.`,
    'If thread context observation is needed, identify and verify the local T3 telemetry database, then configure sensors.thread-observation.threadObservation.contextSourcePath for that installation; do not copy another host path.',
    'Distinguish a verified adaptation, missing evidence or permission, and a confirmed policy or workflow incompatibility. For a blocker, report what you checked, the actual refusal or missing contract, what still works and the smallest supported remedy. Ask the OWNER only for a material choice or policy conflict that remains after investigation.',
    `After configuration, run i247 diagnostics${selector} for current readiness. If the existing setup works without changes, report the verification and skip the PR. Otherwise show the OWNER the diff or a file-by-file preview with the reason for each change. Open the bootstrap PR only after the OWNER confirms the proposal.`,
    'Follow the existing authorization process for permissions, merge, scope admission and agent launch.',
  ];
  output({ steps, next, ...(checked ? { checked } : {}) }, () => `${checked ? `checked: ${checked}\n` : ''}${steps.map((line, index) => `${index + 1}. ${line}`).join('\n')}\nnext: ${next}\n`);
}
