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
    'The public Orca CLI can reject --surface chat for workspace automations even when Orca supports Chat with Reuse session. If it rejects the option, continue in Workspace Automations. Keep the automation disabled and verify Open in → Chat and Reuse session. An ordinary chat started separately cannot be attached to this timer.',
    `${action} Use existing local workspace ${plan.workspaceId} for ${role}.`,
    `The exact configured profile is ${JSON.stringify(profile)}.`,
    "Orca can reject pinning the model and reasoning effort on an automation when Reuse session is enabled. Use the automation's default launch profile only after verifying that it matches the configured profile. After the automation creates its chat, use that chat's model and reasoning settings to select and verify the configured profile.",
    `Use cadence ${plan.interval} (${startupCron(plan.interval)}) in ${plan.timezone}. Use this discovery prompt for the first chat: ${discovery}`,
    'Save and verify the exact ID, workspace, profile, cadence, surface=chat and reuseSession=true. Observe the profile on that saved automation and record automationId and observedProfile together. Use the UI observation when CLI readback omits profile details.',
    'If you can access the Orca UI for this workspace, apply and verify these settings yourself. If you cannot access the UI or confirm a required setting, ask the operator for that exact action and wait.',
    `Resume read-only startup on the same automation ID with ${retry}.`,
    'After startup verifies the saved automation, run that disabled automation once so it creates its own chat. Bind that chat and complete its startup briefing. Then edit the same automation to set the working prompt and enable the schedule. Verify that a scheduled run returns to the bound chat.',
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
    `Only if readback confirms no saved record and the CLI route is unavailable, follow this UI handoff:\n  ${workspaceTimerHandoff(target).replaceAll('\n', '\n  ')}`,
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
