import { labelBindings } from '../cli/config-bindings/github-bindings.js';
import { labelProvisioning } from '../cli/config-bindings/label-provisioning.js';
import { callerGuidance, hostGuidance } from '../ade/guidance.js';
import { configCommandFlag } from '../config/source.js';
import { productDocumentationUrl } from '../config/product-documentation.js';
import { loadedRuntime } from '../runtime/loaded-runtime.js';
import { dirname } from 'node:path';
import { inspectOnboarding } from './hello.js';
import { quote } from './process.js';
import { renderLocalState } from './local-state.js';
import { profileApprovalPlan, readProfileApprovalState } from '../state/owner-profiles.js';
import type { CliContext } from '../cli/input.js';

/** Explain the explicit preparation operations without running them. */
export function runSetup({ values, output }: CliContext) {
  const observed = inspectOnboarding(values.config);
  const { caller, path, exists, localState, issue } = observed;
  const host = hostGuidance(caller.backend);
  const selector = configCommandFlag(path);
  const guidance = callerGuidance(caller, selector);
  const next = setupNext(observed, selector);
  const checked = issue ?? 'The selected configuration is usable. Complete the project checks below before startup.';
  const retry = `i247 setup${selector}`;
  const prerequisite = observed.inspection?.diagnosis ?? observed.gitCheck;
  const config = observed.inspection?.config;
  const ownerProfiles = config && profileApprovalPlan(config, readProfileApprovalState(config));
  const provisioning = setupLabelProvisioning(config, path);
  const steps = [
    ...(provisioning?.lines ?? []),
    ...(prerequisite ? [`Run ${prerequisite} to diagnose the observation, then rerun ${retry} after resolving the reported issue.`] : []),
    ...guidance.setup,
    'From the target root, observe the GitHub default branch and read the available README, product context and existing build and test commands. Reuse the commands that enforce the project’s quality gate.',
    'Read existing AGENTS.md, CLAUDE.md and scoped agent instructions. Preserve them and resolve material policy conflicts with the OWNER before launch, including restrictions on assigned pushes, publication or guarded merges.',
    'Inspect CI workflow inputs, job dependencies and repository rules for required checks and delivery. If policy requires an aggregate check for conditional jobs, verify that it fails when a selected required job fails and use its actual check name.',
    candidateWorkflowGuidance(),
    exists ? `Inspect and reuse valid settings in ${path}.` : 'Run i247 init --draft from the target root to get a read-only draft with the bootstrap roles. Keep candidate files in scratch space and preserve target-relative paths.',
    'Treat init’s workflow and job list as suggestions. Compare ciSource.requiredJobs and requiredChecks with the verified gate. Check the task driver and existing labels, preserve project-owned labels, and propose namespaced labels for separate i247 state if needed.',
    `Read profile candidates from ${host.profileCatalog}. Preserve the required roles, role policy and independent execution and review. For an existing config, check current assignments first and put any proposed reassignment in the draft.`,
    `Run i247 config check${selector} --bindings --format json on the selected configuration. For a draft, pass --config with the draft path and preserve path resolution. Use profile bindings to verify authorized candidates, since catalog presence alone cannot establish account access. Use the report even if the command exits nonzero. Continue reviewing repository, CI, identity, profiles and routes independently, even when the repository has no commits.`,
    'Keep missing quota telemetry or usage unknown and continue identity, profile and route checks under existing quota policy. For incomplete settings or inventory, inspect supported evidence for the same target and defer only the action that needs it. For ambiguous accounts, show exact choices and continue independent checks while awaiting selection. For confirmed sign-out or an unsupported operation, identify the affected role, inspect supported alternatives and request only the missing authorization or decision. Preserve valid bindings and stop probing once supported sources are exhausted.',
    'From the binding report, record pending label provisioning and propose creating a missing named branch from the observed suggestedBase SHA. If branch creation requires a first commit and no approved source is available, report that decision while completing the other checks. Run the target’s real quality commands where available.',
    host.observation,
    ...(host.standingWorkspace ? [host.standingWorkspace] : []),
    'Work through reversible setup in a scratch checkout. For a refusal, reproduce it and look for a supported equivalent or minimal adapter. Continue the unaffected work. Distinguish missing evidence or permissions from a confirmed incompatibility.',
    "Review the local i247 state report before the first write. Preserve existing ignore rules that cover the reported directories and nested files. After verifying the Git evidence, include any missing root-anchored patterns in the proposed bootstrap diff and rerun setup. Inspect tracked files before proposing any cleanup.",
    'For a material blocker, report what you checked, the actual refusal or missing contract, what still works and the smallest supported remedy. Ask the OWNER only for a material choice or policy conflict.',
    'If writes are needed, show the OWNER the complete draft, proposed diff or file-by-file preview, profile choices, caveats and pending writes. Ask once for approval of the combined plan and allow corrections. Only after confirmation apply the agreed config, create the approved branches at the agreed SHA and open the bootstrap PR if needed. If the existing setup passes verification as-is, report the result and skip the PR.',
    'For a first installation, show the resolved role profile assignments in the setup plan and get explicit OWNER approval. Record it in initialized state before startup. If a host constraint changes a bootstrap profile, get approval for the revised assignment before launch.',
    ...(ownerProfiles?.required ? [`Record the explicit OWNER instruction with: ${ownerProfiles.command}`] : []),
    'The OWNER decides bootstrap PR merge, scope admission and agent launch; do not infer approval.',
    `After applying the plan, rerun i247 config check${selector} --bindings on the resulting configuration and report verified bindings and outstanding caveats. Then run i247 startup${selector} for readiness. A trial agent launch requires separate authorization.`,
    `After binding the authorized coordinator session and before the first task, provision configured labels with i247 config labels${selector} --role ROLE --session ACTUAL_SESSION. Use the role with github.update and its actual session from the binding report or host. Run from the verified launcher, then recheck the bindings.`,
  ];
  output({ route: 'setup', config: path, ade: caller.backend, steps, next, localState, checked, ownerProfiles, ...provisioning?.json }, () =>
    `config: ${path}\nade: ${guidance.observation}\nchecked: ${checked}\n${renderLocalState(localState)}${ownerProfiles ? `Role profiles: ${JSON.stringify(ownerProfiles.assignments)}\n` : ''}${steps.map((line, index) => `${index + 1}. ${line}`).join('\n')}\nnext: ${next}\n`);
}

function setupLabelProvisioning(config: NonNullable<ReturnType<typeof inspectOnboarding>['inspection']>['config'], path: string) {
  if (!config?.githubReadiness) return;
  return labelProvisioning(config, path, labelBindings(config.githubReadiness.repository, config));
}

function candidateWorkflowGuidance() {
  const guide = 'docs/manual-ci.md#install-the-target-workflow';
  const example = 'examples/ci/check.yml';
  const sha = loadedRuntime()?.sha;
  const source = sha ? '' : 'Run i247 version with the verified launcher to identify the i247 source revision for these product paths. ';
  const guideLocation = sha ? productDocumentationUrl(guide, sha) : guide;
  const exampleLocation = sha ? productDocumentationUrl(example, sha) : example;
  return `${source}Verify exact-candidate dispatch inputs and SHA validation against ${guideLocation}. If support is missing, use ${exampleLocation} to prepare a compatible workflow patch that preserves existing triggers, jobs and quality commands.`;
}

function setupNext({ exists, path, inspection, route, gitCheck }: ReturnType<typeof inspectOnboarding>, selector: string) {
  if (!exists) return `cd ${quote(dirname(path))} && i247 init --draft`;
  if (inspection?.problem) return inspection.diagnosis ?? inspection.next;
  if (gitCheck) return gitCheck;
  if (route === 'setup') return `i247 config check${selector} --bindings\nUse the report even if the check exits nonzero and continue independent setup checks.`;
  return `i247 startup${selector}`;
}
