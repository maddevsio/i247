import { quote } from '../../onboarding/process.js';
import { compatibilityAdvisory } from './startup-compatibility.js';

export function workspaceChatReuseBlock(cli: string, id: string, workspaceId: string) {
  const args = [cli, '<bundled-runtime-client.js>', id, workspaceId];
  return "```bash\nnode - " + args.map(quote).join(' ') + " <<'NODE'\n" + script + '\nNODE\n```';
}

const script = String.raw`const { execFileSync } = require('node:child_process');
const { realpathSync } = require('node:fs');
const { isAbsolute } = require('node:path');

const [cli, clientPath, id, workspaceId] = process.argv.slice(2);
${compatibilityAdvisory}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function status(advisory) {
  const response = JSON.parse(execFileSync(cli, [
    'status', '--environment', 'local', '--json',
  ], { encoding: 'utf8', timeout: 15000 }));
  const { app, runtime } = response.result ?? {};
  if (advisory) adviseCompatibility(runtime?.appVersion);
  check(response.ok && app?.running && Number.isSafeInteger(app.pid) && app.pid > 0,
    'Cannot verify a running local Orca Desktop process.');
  check(runtime?.reachable && runtime.runtimeId, 'Cannot verify a reachable local Orca runtime and its identity.');
  return { pid: app.pid, runtimeId: runtime.runtimeId };
}

async function main() {
  check(cli && id && workspaceId && clientPath && isAbsolute(clientPath),
    'Expected the Orca CLI, absolute runtime client path, automation ID and workspace ID.');
  const { pid, runtimeId } = status(true);
  const client = realpathSync(clientPath);
  const { RuntimeClient } = require(client);
  const orca = new RuntimeClient(undefined, 15000, null, null);

  async function call(method, params) {
    const response = await orca.call(method, params, { requestSelection: {
      paramsForStatus: current => {
        check(current.runtimeId === runtimeId, 'Orca changed before the native request.');
        return params;
      },
    } });
    const action = method === 'automation.update' ? 'workspace Chat + Reuse (automation.update)' : method;
    check(response.ok, 'Orca refused ' + action + '.');
    check(response._meta?.runtimeId === runtimeId,
      'The bundled client did not reach the verified Orca runtime.');
    return response.result;
  }
  function verify(automation) {
    check(automation?.id === id && automation.workspaceId === workspaceId
      && automation.workspaceMode === 'existing' && automation.enabled === false
      && !automation.bot, 'Expected the exact disabled workspace automation.');
  }

  const { automation, owner } = await call('automation.show', { id });
  verify(automation);
  if (automation.surface !== 'chat' || automation.reuseSession !== true) {
    check(owner, 'The saved automation has no owner receipt.');
    const current = status();
    check(current.pid === pid && current.runtimeId === runtimeId,
      'Orca changed before the update. Inspect the saved automation before retrying.');
    await call('automation.update', {
      id, expectedOwner: owner,
      updates: { launchSetupPatch: { surface: 'chat' }, reuseSession: true },
    });
  }
  const { automation: saved } = await call('automation.show', { id });
  verify(saved);
  check(saved.surface === 'chat' && saved.reuseSession === true,
    'Could not verify Chat + Reuse on the saved automation.');
  console.log(JSON.stringify({ id, workspaceId, surface: saved.surface,
    reuseSession: saved.reuseSession, enabled: saved.enabled }));
}

main().catch(error => {
  console.error(error.message + ' Before editing, confirm the exact existing Workspace Automation, its workspace, ownership and disabled state.'
    + ' If any check is unverified or disagrees, inspect and reconcile it before editing.'
    + ' Once confirmed, use Open in → Chat and Reuse session if available, preserve the YAML, keep the automation disabled,'
    + ' and verify both saved settings before rerunning startup. An ordinary native chat remains available if its effective profile can be verified.');
  process.exitCode = 1;
});`;
