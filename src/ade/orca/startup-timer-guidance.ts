import type { FactoryConfig } from '../../config/config.js';
import { quote } from '../../onboarding/process.js';
import { workspaceChatReuseBlock } from './startup-chat-reuse.js';

type Profile = FactoryConfig['profiles'][string];
type WorkspaceTimerPatch = { cli: string; role: string; workspaceId: string; profile: Profile; retry: string };

const gap = "The public Orca CLI on this host cannot set Chat for a Workspace Automation.";
const locateClient = "Find the RuntimeClient bundled with the running local Orca. Look for out/cli/runtime/client.js under app.asar.unpacked in that Orca installation. Use the local Orca status or the running application's location to locate the installation. Replace <bundled-runtime-client.js> with the module's absolute path.";

export function workspaceTimerPatch(target: WorkspaceTimerPatch, id: string, editHelp?: string) {
  if (hasWorkspaceEdit(editHelp)) {
    const command = `${quote(target.cli)} automations edit ${quote(id)} --environment local --json --surface chat --reuse-session`;
    return `Use ${command}. Read back the same disabled automation and verify Chat and Reuse session, then rerun:\n${target.retry}`;
  }
  return [
    `Role: ${target.role}`,
    `Workspace: ${target.workspaceId}`,
    `Automation: ${id} (disabled)`,
    `Profile: ${[target.profile.provider, target.profile.model, target.profile.effort].filter(Boolean).join('/')}`,
    `Next: Use the inline script to set Open in → Chat and Reuse session for this saved automation. ${gap}`,
    '',
    locateClient,
    '',
    workspaceChatReuseBlock(target.cli, id, target.workspaceId),
    '',
    `The script returns the saved ID, workspace, surface, reuseSession and enabled state. Rerun ${target.retry} to verify the timer and its reuse chat.`,
  ].join('\n');
}

function hasWorkspaceEdit(help: string | undefined) {
  if (!help || !/^Usage:.*\bautomations edit\s+<[^>]+>/m.test(help)) return false;
  const workspaceFlag = workspaceFlags(help);
  return /\bchat\b/i.test(workspaceFlag('--surface') ?? '') && Boolean(workspaceFlag('--reuse-session'));
}

function workspaceFlags(help: string) {
  const lines = help.split('\n').map(line => line.trimStart());
  return (flag: string) => lines.find(line => line.startsWith(flag + ' ')
    && /\bworkspace\b/i.test(line) && !/\bbot\b/i.test(line));
}
