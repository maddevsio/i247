import type { FactoryConfig } from '../../config/config.js';
import { quote } from '../../onboarding/process.js';
import { startupCron, type OrcaRolePlan } from '../../onboarding/startup-orca-input.js';

type Periodic = Extract<OrcaRolePlan, { mode: 'periodic' }>;
type Profile = FactoryConfig['profiles'][string];

export type WorkspaceTimerTarget = {
  cli: string; role: string; name: string; plan: Periodic; profile: Profile; discovery: string; retry: string;
};

export function workspaceTimerHandoff(target: WorkspaceTimerTarget, id?: string) {
  const { role, name, plan, profile, discovery, retry } = target;
  const action = id
    ? `Ensure automation ${id} is disabled and leave it disabled. Open that exact automation and retain automationId=${id} in the plan.`
    : `Create a disabled automation named ${name} and record its saved ID as automationId in the plan.`;
  return [
    'Continue in Orca Workspace Automations.',
    `${action} Use existing local workspace ${plan.workspaceId} for ${role}.`,
    `Choose Open in → Chat, set Reuse session and select the exact configured profile ${JSON.stringify(profile)}.`,
    `Use cadence ${plan.interval} (${startupCron(plan.interval)}) in ${plan.timezone}. Use this discovery prompt for the first chat: ${discovery}`,
    'Save and verify the exact ID, workspace, profile, cadence, surface=chat and reuseSession=true. Observe the profile on that saved automation and record automationId and observedProfile together. Use the UI observation when CLI readback omits profile details.',
    'If you can access the Orca UI for this workspace, apply and verify these settings yourself. If you cannot access the UI or confirm a required setting, ask the operator for that exact action and wait.',
    `Resume read-only startup on the same automation ID with ${retry}. The first verified run creates its own chat; an existing ordinary chat cannot be attached.`,
  ].join('\n');
}

export function workspaceTimerCreate(target: WorkspaceTimerTarget, help?: string) {
  const { cli, plan, name, profile, discovery } = target;
  const handoff = workspaceTimerHandoff(target);
  if (profile.options || !hasWorkspaceCreate(help, profile.effort)) return handoff;
  const args = ['--model', profile.model, ...(profile.effort ? ['--effort', profile.effort] : []),
    '--workspace', `id:${plan.workspaceId}`, '--name', name, '--trigger', startupCron(plan.interval),
    '--timezone', plan.timezone, '--provider', profile.provider, '--prompt', discovery];
  return `Use ${cli} automations create --environment local --json --disabled --workspace-mode existing --surface chat --reuse-session ${args.map(quote).join(' ')}. Inspect automation list/show and run history before any retry. Save its ID and use startup for readback before testing. If an option is rejected, check for a saved record and reconcile its ID before taking the UI route.\n${handoff}`;
}

function hasWorkspaceCreate(help: string | undefined, effort: string | undefined) {
  if (!help) return false;
  const flags = ['--disabled', '--workspace-mode'];
  const workspaceOptions = ['--reuse-session', '--model', ...(effort ? ['--effort'] : [])];
  const lines = help.split('\n').map(line => line.trimStart());
  const workspaceFlag = (flag: string) => lines.find(line => line.startsWith(flag + ' ')
    && /\bworkspace\b/i.test(line) && !/\bbot\b/i.test(line));
  return flags.every(flag => help.includes(flag)) && /\bchat\b/i.test(workspaceFlag('--surface') ?? '')
    && workspaceOptions.every(flag => workspaceFlag(flag));
}
