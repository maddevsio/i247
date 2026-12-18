import type { FactoryConfig } from '../../config/config.js';
import { startupCron, type OrcaRolePlan } from '../../onboarding/startup-orca-input.js';
import { quote } from '../../onboarding/process.js';
import { workspaceChatReuseBlock } from './startup-chat-reuse.js';

type Periodic = Extract<OrcaRolePlan, { mode: 'periodic' }>;
type Profile = FactoryConfig['profiles'][string];

export type WorkspaceTimerTarget = {
  cli: string; role: string; name: string; plan: Periodic; profile: Profile; portable?: true; discovery: string; retry: string;
};

const gap = "The public Orca CLI on this host cannot set Chat for a Workspace Automation.";
const locateClient = "Find the RuntimeClient bundled with the running local Orca. Look for out/cli/runtime/client.js under app.asar.unpacked in that Orca installation. Use the local Orca status or the running application's location to locate the installation. Replace <bundled-runtime-client.js> with the module's absolute path.";

function roleDetails({ role, plan }: WorkspaceTimerTarget) {
  return [`Role: ${role}`, `Workspace: ${plan.workspaceId}`];
}

function profileLine(profile: Profile) {
  return `Profile: ${[profile.provider, profile.model, profile.effort].filter(Boolean).join('/')}`;
}

export function workspaceTimerProfile(target: WorkspaceTimerTarget) {
  return [
    'Keep the automation disabled and read back the exact saved record. Verify its workspace, provider, cadence and timezone.',
    '',
    'If the saved automation uses the workspace default, read the effective provider catalog for this workspace:',
    '',
    `${quote(target.cli)} agent models --environment local --json --agent ${quote(target.profile.provider)} --worktree ${quote(`id:${target.plan.workspaceId}`)}`,
    '',
    `When readback shows the automation uses the default, and the workspace catalog reports the configured model and effort as the verified default, record the observed provider, model and effort as observedProfile beside automationId in that role's plan. If the saved automation overrides the profile, verify the effective profile on that record. If no matching profile can be established, keep the automation disabled and continue with startup's profile reconciliation for that role. A configured profile printed above is the expected value.`,
    '',
    'Rerun:',
    target.retry,
    '',
    "Follow the next action printed by startup. Run the discovery prompt only on the saved ID that startup has verified. After the automation creates its chat, use startup's own bind, briefing and recurring prompt output for that role.",
  ].join('\n');
}

export function workspaceTimerPatch(target: WorkspaceTimerTarget, id: string, editHelp?: string) {
  if (hasWorkspaceEdit(editHelp)) {
    const command = `${quote(target.cli)} automations edit ${quote(id)} --environment local --json --surface chat --reuse-session`;
    return `Use ${command}. Read back the same disabled automation and verify Chat and Reuse session, then rerun:\n${target.retry}`;
  }
  return [
    ...roleDetails(target),
    `Automation: ${id} (disabled)`,
    profileLine(target.profile),
    `Next: Use the inline script to set Open in → Chat and Reuse session for this saved automation. ${gap}`,
    '',
    locateClient,
    '',
    workspaceChatReuseBlock(target.cli, id, target.plan.workspaceId),
    '',
    'The script returns the saved ID, workspace, surface, reuseSession and enabled state. ' +
      (target.portable ? `Rerun ${target.retry} to verify the timer and its reuse chat.` : workspaceTimerProfile(target)),
  ].join('\n');
}

function defaultTimerCreate(target: WorkspaceTimerTarget) {
  const { cli, plan, name, profile, discovery } = target;
  const create = `${quote(cli)} automations create --environment local --json --name ${quote(name)}`
    + ` --workspace ${quote(`id:${plan.workspaceId}`)} --workspace-mode existing --provider ${quote(profile.provider)}`
    + ` --trigger ${quote(startupCron(plan.interval))} --timezone ${quote(plan.timezone)}`
    + ` --prompt ${quote(discovery)} --disabled --reuse-session`;
  return [
    ...roleDetails(target),
    `Automation: ${name}`,
    `Schedule: ${plan.interval} (${startupCron(plan.interval)}) in ${plan.timezone}`,
    profileLine(profile),
    'Next: Create the disabled workspace automation with Reuse session. The public Orca CLI on this host cannot set Open in → Chat for a Workspace Automation. The next startup step provides the script for that setting.',
    '',
    create,
    '',
    'Read back the saved automation, record its ID as automationId in your plan, then rerun:',
    target.retry,
    'If the create result is ambiguous, reconcile the inventory before trying again.',
  ].join('\n');
}

export function workspaceTimerCreate(target: WorkspaceTimerTarget, help?: string) {
  const { cli, plan, name, profile, discovery } = target;
  if (profile.options || !hasWorkspaceCreate(help, profile.effort)) return defaultTimerCreate(target);
  const args = ['--model', profile.model, ...(profile.effort ? ['--effort', profile.effort] : []),
    '--workspace', `id:${plan.workspaceId}`, '--name', name, '--trigger', startupCron(plan.interval),
    '--timezone', plan.timezone, '--provider', profile.provider, '--prompt', discovery];
  const command = `${quote(cli)} automations create --environment local --json --disabled --workspace-mode existing --surface chat --reuse-session ${args.map(quote).join(' ')}`;
  const inventory = `${quote(cli)} automations list --environment local --json`;
  return [
    `Use ${command}.`,
    `After any CLI create result, inspect ${inventory} and read back the exact saved record before retrying.`,
    `If the record was saved, record its ID as automationId and resume startup on that same ID with ${target.retry}.`,
    'If readback is unavailable or the identity is ambiguous, reconcile the inventory and saved record before creating anything.',
    `Only if readback confirms no saved record and the CLI route is unavailable, use the following fallback:\n${defaultTimerCreate(target)}`,
  ].join('\n');
}

function hasWorkspaceEdit(help: string | undefined) {
  if (!help || !/^Usage:.*\bautomations edit\s+<[^>]+>/m.test(help)) return false;
  const workspaceFlag = workspaceFlags(help);
  return /\bchat\b/i.test(workspaceFlag('--surface') ?? '') && Boolean(workspaceFlag('--reuse-session'));
}

function hasWorkspaceCreate(help: string | undefined, effort: string | undefined) {
  if (!help) return false;
  const flags = ['--disabled', '--workspace-mode'];
  const workspaceOptions = ['--reuse-session', '--model', ...(effort ? ['--effort'] : [])];
  const workspaceFlag = workspaceFlags(help);
  return flags.every(flag => help.includes(flag)) && /\bchat\b/i.test(workspaceFlag('--surface') ?? '')
    && workspaceOptions.every(flag => workspaceFlag(flag));
}

function workspaceFlags(help: string) {
  const lines = help.split('\n').map(line => line.trimStart());
  return (flag: string) => lines.find(line => line.startsWith(flag + ' ')
    && /\bworkspace\b/i.test(line) && !/\bbot\b/i.test(line));
}
