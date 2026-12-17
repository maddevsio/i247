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
  if (profile.options || !hasWorkspaceCreate(help, profile.effort)) return workspaceTimerHandoff(target);
  const args = ['--model', profile.model, ...(profile.effort ? ['--effort', profile.effort] : []),
    '--workspace', `id:${plan.workspaceId}`, '--name', name, '--trigger', startupCron(plan.interval),
    '--timezone', plan.timezone, '--provider', profile.provider, '--prompt', discovery];
  return [
    `Use ${cli} automations create --environment local --json --disabled --workspace-mode existing --surface chat --reuse-session ${args.map(quote).join(' ')}.`,
    `After any CLI create result, inspect ${cli} automations list --environment local --json and read back the exact saved record before retrying or opening any UI fallback.`,
    `If the record was saved, record its ID as automationId and resume startup on that same ID with ${target.retry}.`,
    'If readback is unavailable or the identity is ambiguous, reconcile the inventory and saved record before creating anything.',
    `Only if readback confirms no saved record and the CLI route is unavailable, create the disabled automation ${name} in Orca Workspace Automations. Use existing workspace ${plan.workspaceId}, Open in → Chat, Reuse session, profile ${JSON.stringify(profile)}, cadence ${plan.interval} in ${plan.timezone}, and the same discovery prompt. Record the saved ID and rerun startup for verification.`,
  ].join('\n');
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
