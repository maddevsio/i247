import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { resolveCaller, type Caller } from '../ade/caller.js';
import type { CliContext } from '../cli/input.js';
import { discoverConfig } from '../config/discovery.js';
import type { FactoryConfig } from '../config/config.js';
import { configCommandFlag } from '../config/source.js';
import { inspectConfig } from './config-inspection.js';
import { quote } from './process.js';
import { inspectLocalState } from './local-state.js';

interface OnboardingInspection {
  caller: Caller;
  path: string;
  exists: boolean;
  inspection?: ReturnType<typeof inspectConfig>;
  localState: ReturnType<typeof inspectLocalState>;
  issue?: string;
  gitCheck?: string;
  route: 'setup' | 'startup';
}

export function inspectOnboarding(selected?: string): OnboardingInspection {
  const caller = resolveCaller();
  const path = resolve(selected ?? discoverConfig() ?? 'i247.yaml');
  const exists = existsSync(path);
  const inspection = exists ? inspectConfig(path) : undefined;
  const config = inspection?.config ?? inspection?.tracked;
  const localState = !inspection || config ? inspectLocalState(path, dirname(path), config) : [];
  const unavailable = localState.find(entry => entry.status === 'unavailable');
  const gitCheck = unavailable && `git -C ${quote(unavailable.root)} rev-parse --show-toplevel`;
  const issue = inspection?.problem ?? preparationIssue(exists, config, localState, gitCheck);
  return { caller, path, exists, inspection, localState, issue, gitCheck, route: issue ? 'setup' : 'startup' };
}

function preparationIssue(exists: boolean, config: FactoryConfig | undefined, localState: OnboardingInspection['localState'], gitCheck?: string) {
  if (!exists) return 'The selected configuration is missing.';
  if (!config?.githubReadiness) return 'The repository and quality-gate contract is missing.';
  if (gitCheck) return 'Git ignore evidence is unknown. Verify the Git checkout before proposing ignore changes.';
  if (localState.some(entry => ['missing', 'tracked'].includes(entry.status))) return 'Local state has missing ignore rules or tracked files.';
  return undefined;
}

/** Route preparation and startup independently of role bindings or timer receipts. */
export function runHello({ values, output }: CliContext) {
  const { caller, path, localState, issue, gitCheck, route } = inspectOnboarding(values.config);
  const observedOrcaRuntime = caller.backend === null && caller.orcaRuntimeReady;
  const selector = configCommandFlag(path);
  const next = `i247 ${route}${selector}`;
  const fallback = route === 'startup' && observedOrcaRuntime
    ? { label: 'Optional Orca planning fallback', command: `i247 startup --ade orca${selector}` } : undefined;
  const checked = issue ?? 'Configuration is usable. Startup checks roles, schedules and any holds.';
  const ade = observedOrcaRuntime ? 'Local Orca runtime is ready. Caller identity is unverified.'
    : caller.backend ?? [caller.reason, 'Verify the intended ADE by rerunning from a live host chat.'].filter(Boolean).join(' ');
  const followUp = gitCheck ? [`Git ignore evidence is unknown. Run ${gitCheck} before proposing ignore changes.`] : [];
  output({ route, config: path, ade: caller.backend, adeObservation: ade, checked, next, ...fallback && { fallback }, localState, steps: [checked, ...followUp] },
    () => `config: ${path}\nade: ${ade}\nchecked: ${[checked, ...followUp].join('\n')}\nnext: ${next}\n${fallback ? `${fallback.label}: ${fallback.command}\n` : ''}`);
}
