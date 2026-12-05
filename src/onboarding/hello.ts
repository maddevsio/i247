import { configCommandFlag } from '../config/config-source.js';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { discoverConfig } from '../config/config-discovery.js';
import { inspectConfig } from './config-inspection.js';
import { inspectLocalState, renderLocalState } from './local-state.js';
import type { CliContext } from '../cli/cli-input.js';

/** Offer an actionable setup route without changing the target or launching agents. */
export function runHello({ values, output }: CliContext) {
  const path = values.config ?? discoverConfig() ?? join(process.cwd(), 'i247.yaml');
  const exists = existsSync(path);
  const inspection = exists ? inspectConfig(path, true) : undefined;
  const localState = inspectHelloState(path, inspection);
  const selector = configCommandFlag(exists ? path : undefined);
  const next = exists ? inspection?.next ?? `i247 diagnostics${selector}` : 'i247 init';
  const checked = inspection?.problem;
  const steps = [
    'From the target root, confirm the GitHub default branch and read the README, product context and existing build and test commands. Reuse the commands that enforce the project’s quality gate.',
    'Read existing AGENTS.md, CLAUDE.md and scoped agent instructions. Preserve them and resolve material policy conflicts with the OWNER before launch, including restrictions on assigned pushes, publication or guarded merges.',
    'Inspect CI workflow inputs, job dependencies and repository rules for required checks and delivery. If policy requires an aggregate check for conditional jobs, verify that it fails when a selected required job fails and use its actual check name.',
    'Verify exact-candidate dispatch inputs and SHA validation against the manual CI contract. If support is missing, prepare the smallest compatible workflow patch and preserve existing triggers and jobs.',
    exists ? `Inspect and reuse valid settings in ${path}.` : 'Use i247 init in a scratch checkout to draft configuration.',
    'Treat init’s workflow and job list as suggestions. Compare ciSource.requiredJobs and requiredChecks with the verified gate. Check the task driver and existing labels, preserve project-owned labels, and propose namespaced labels for separate i247 state if needed.',
    `Verify available provider profiles, role routing and the delivery convention. Run i247 config check${selector} and the target’s real quality commands. Mark inferred settings unverified until checked.`,
    'If thread context observation is needed, identify and verify the local T3 telemetry database, then configure sensors.thread-observation.threadObservation.contextSourcePath for that installation; do not copy another host path.',
    'Work through reversible setup in a scratch checkout. For a refusal, reproduce it and look for a supported equivalent or minimal adapter. Continue the unaffected work. Distinguish missing evidence or permissions from a confirmed incompatibility.',
    "Review the local i247 state report before the first write. Preserve existing ignore rules that cover the reported directories and nested files. Include any missing root-anchored patterns in the proposed bootstrap diff and rerun hello. Inspect tracked files before proposing any cleanup.",
    'For a material blocker, report what you checked, the actual refusal or missing contract, what still works and the smallest supported remedy. Ask the OWNER only for a material choice or policy conflict.',
    'If changes are needed, show the OWNER the proposed diff or a file-by-file preview with reasons. Open the bootstrap PR only after confirmation of that proposal. If the existing setup passes verification as-is, report the result and skip the PR.',
    'The OWNER decides bootstrap PR merge, scope admission and agent launch; do not infer approval.',
    `After configuration, run i247 diagnostics${selector} for current readiness and the first blocker.`,
  ];
  output({ steps, next, localState, ...(checked ? { checked } : {}) }, () => `${checked ? `checked: ${checked}\n` : ''}${renderLocalState(localState)}${steps.map((line, index) => `${index + 1}. ${line}`).join('\n')}\nnext: ${next}\n`);
}

function inspectHelloState(path: string, inspection: ReturnType<typeof inspectConfig> | undefined) {
  const config = inspection?.config ?? inspection?.tracked;
  return !inspection || config ? inspectLocalState(path, dirname(resolve(path)), config) : [];
}
