import type { FactoryConfig } from '../../config/config.js';
import { quote } from '../../onboarding/process.js';
import { effectiveOrcaOptions } from './chat-profile.js';
import { compatibilityAdvisory } from './startup-compatibility.js';

type Target = {
  cli: string; role: string; session: string; workspace: string; timer?: string;
  profile: FactoryConfig['profiles'][string]; observed?: unknown; retry: string;
};

export function profileRepair(target: Target) {
  const hold = target.timer ? ' Keep automation ' + target.timer + ' disabled until the profile matches.' : '';
  const summary = [
    'Persist the configured profile in the exact Orca chat ' + target.session + ' for ' + target.role + '.' + hold,
    'Observed ' + JSON.stringify(target.observed ?? null) + '. Required ' + JSON.stringify(target.profile) + '.',
  ];
  if (process.platform !== 'linux') return [...summary,
    'Inspect and confirm the effective settings in this native chat using the Orca UI, then rerun ' + target.retry + '.',
  ].join('\n');
  return [
    ...summary,
    'Run this step on the local Orca Desktop host. It checks the effective profile and reruns startup after confirmation.',
    '',
    '```bash',
    "node - " + quote(JSON.stringify(target)) + " <<'NODE' && " + target.retry,
    repairScript,
    'NODE',
    '```',
  ].join('\n');
}

const repairScript = String.raw`const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { realpathSync } = require('node:fs');
const { homedir } = require('node:os');
const { dirname, join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const { cli, role, session, workspace, timer, profile, retry } = JSON.parse(process.argv[2]);
const { provider, model, effort, options = {} } = profile;
const desired = { model, ...(effort && { effort }), ...options };
const refusalAdvice = ' Preserve the YAML. Any change to the requested profile is an owner decision.'
  + (timer ? ' Keep the timer disabled until startup verifies the effective profile.' : '');

${compatibilityAdvisory}
${effectiveOrcaOptions.toString()}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function local(args) {
  const response = JSON.parse(execFileSync(cli, [...args, '--environment', 'local', '--json'],
    { encoding: 'utf8', timeout: 15000 }));
  check(response.ok, 'Orca refused the local read: ' + args.join(' ') + '.');
  return response;
}

function status(advisory) {
  check(process.platform === 'linux', 'Automatic persistent profile repair requires Linux.');
  const { app, runtime } = local(['status']).result ?? {};
  if (advisory) adviseCompatibility(runtime?.appVersion);
  check(app?.running && Number.isSafeInteger(app.pid) && app.pid > 0,
    'Cannot verify a running local Orca Desktop process.');
  check(runtime?.reachable && runtime.runtimeId, 'Cannot verify a reachable local Orca runtime and its identity.');
  return { pid: app.pid, runtimeId: runtime.runtimeId };
}

function bundled(pid) {
  try {
    const out = join(dirname(realpathSync('/proc/' + pid + '/exe')), 'resources/app.asar.unpacked/out');
    const client = require(join(out, 'cli/runtime/client.js'));
    const mutation = require(join(out, 'shared/agent-session/lifecycle/operations/structured-agent-session-mutation.js'));
    check(typeof client.RuntimeClient === 'function'
      && typeof mutation.createStructuredAgentSessionOperationId === 'function'
      && typeof mutation.structuredAgentSessionPayloadFingerprint === 'function', 'required native exports are missing');
    return { ...client, ...mutation };
  } catch (error) {
    throw new Error('The bundled Orca profile repair client is unavailable: ' + error.message + '.');
  }
}

function persisted() {
  const dir = process.env.ORCA_USER_DATA_PATH ?? process.env.ORCA_DEV_USER_DATA_PATH
    ?? join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'orca');
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(join(dir, 'agent-session-domain.db'), { readOnly: true });
  try {
    const row = db.prepare('SELECT record_json FROM agent_session_records WHERE session_id = ?').get(session);
    const data = JSON.parse(row?.record_json ?? 'null');
    check(data?.sessionId === session && data.provider === provider && data.location?.workspaceId === workspace
      && data.location.executionHostId === 'local' && data.lease?.runtimeKind === 'native'
      && Number.isSafeInteger(data.lease.runtimeFence), 'The saved record does not confirm the exact local native chat and lease.');
    return data;
  } finally {
    db.close();
  }
}

function verifyPlan() {
  const plan = JSON.parse(execFileSync('bash', ['-c', retry + ' --format json'],
    { encoding: 'utf8', timeout: 45000 })).orcaPlan;
  const owners = plan?.roles.filter(row => row.session?.sessionId === session
    || (row.recordedSession?.backend === 'orca' && row.recordedSession.sessionId === session)
    || (timer && row.automationId === timer));
  const row = owners?.[0];
  check(owners?.length === 1 && row.role === role && row.session?.sessionId === session
    && row.session.backend === 'orca' && row.workspaceId === workspace && row.automationId === timer
    && isDeepStrictEqual(row.profile, profile), 'Startup no longer confirms exclusive ownership of this chat and configured profile.');
  return row;
}

function verifyLocalTarget(runtimeId) {
  const { result: chat, _meta } = local(['agent', 'show', session]);
  const [place] = chat.places ?? [];
  check(_meta?.runtimeId === runtimeId && chat.kind === 'chat' && chat.orcaSessionId === session
    && chat.places.length === 1 && place.kind === 'chat' && place.hostId === 'local'
    && place.worktreeId === workspace && place.agent === provider && ['idle', 'done'].includes(place.state),
    'The exact local Orca chat, workspace, provider and idle state could not be verified.');
  if (!timer) return;
  const response = local(['automations', 'show', timer]);
  const saved = response.result.automation;
  check(response._meta?.runtimeId === runtimeId && saved?.id === timer && saved.workspaceId === workspace
    && saved.agentId === provider && saved.workspaceMode === 'existing' && !saved.bot
    && saved.surface === 'chat' && saved.reuseSession === true && saved.enabled === false,
    'The exact Workspace Automation must still be disabled with Chat + Reuse.');
}

function missingChoice(models) {
  const choice = Array.isArray(models) && models.find(item => item?.id === model);
  if (!choice) return 'model ' + model;
  if (effort && !(Array.isArray(choice.efforts) && choice.efforts.some(item => item?.value === effort))) {
    return 'effort ' + effort;
  }
  if (Object.hasOwn(effectiveOrcaOptions(options), 'serviceTier') && !(Array.isArray(choice.serviceTiers)
    && choice.serviceTiers.some(item => item?.value === options.serviceTier))) {
    return 'Speed ' + options.serviceTier;
  }
}

function workspaceCatalog(runtimeId) {
  let response;
  try {
    response = local(['agent', 'models', '--agent', provider, '--worktree', 'id:' + workspace]);
  } catch (error) {
    throw new Error('The Orca workspace catalog is unavailable: ' + error.message + '.');
  }
  check(response._meta?.runtimeId === runtimeId, 'The Orca workspace catalog did not confirm the verified runtime.');
  check(response.result?.agent === provider, 'The Orca workspace catalog did not confirm provider ' + provider + '.');
  return response.result.models;
}

function choices(catalog, runtimeId) {
  const models = catalog?.models;
  const live = Array.isArray(models) && models.length && models.every(item => typeof item?.id === 'string' && item.id);
  if (!live) return workspaceCatalog(runtimeId);
  if (!Array.isArray(catalog.listedModelIds)) return models;
  check(models.some(item => item.id === model) === catalog.listedModelIds.includes(model),
    'Orca model evidence conflicts. Reconcile the exact chat catalog before changing settings.');
  return missingChoice(models) ? workspaceCatalog(runtimeId) : models;
}

function checkReadback(catalog, stored, key) {
  const current = catalog?.current;
  const confirmed = current?.confirmed?.includes(key);
  if (confirmed && stored[key] !== undefined) {
    check(current[key] === stored[key], 'Effective and saved ' + key + ' disagree. Reconcile this chat before changing settings.');
  }
  return confirmed && current[key] === desired[key];
}

function pending(key) {
  return 'Effective ' + key + ' is pending confirmation. '
    + (timer
      ? 'Keep the same automation disabled. With owner authorization, verify it has a harmless discovery prompt before using Run now, then rerun startup. A working prompt is unsafe for this check.'
      : 'Confirm this setting in the same native chat and rerun startup.');
}

function verifyChoice(key, catalog, runtimeId) {
  const choice = choices(catalog, runtimeId).find(item => item?.id === model);
  check(choice, 'The Orca session catalog did not confirm support for model ' + model + '.');
  if (key === 'model') return;
  const list = key === 'effort' ? choice.efforts : choice.serviceTiers;
  check(Array.isArray(list) && list.length, pending(key));
  check(list.some(item => item?.value === desired[key]), 'The Orca session catalog did not confirm support for ' + key + ' ' + desired[key] + '.');
}

async function main() {
  const desktop = status(true);
  verifyPlan();
  verifyLocalTarget(desktop.runtimeId);
  const { RuntimeClient, createStructuredAgentSessionOperationId, structuredAgentSessionPayloadFingerprint } = bundled(desktop.pid);
  const client = new RuntimeClient(undefined, 15000, null, null);
  async function call(method, params) {
    let response;
    try {
      response = await client.call(method, params, { requestSelection: {
        paramsForStatus: current => {
          check(current.runtimeId === desktop.runtimeId, 'Orca changed before the native request.');
          return params;
        },
      } });
    } catch (error) {
      const unavailable = ['method_not_found', 'capability_unsupported', 'structured_agent_session_unsupported'];
      if (!unavailable.includes(error.code)) throw error;
      throw new Error('Orca capability ' + method + ' is unavailable: ' + error.message + '.');
    }
    check(response.ok, 'Orca refused ' + method + '.');
    check(response._meta?.runtimeId === desktop.runtimeId, 'The client did not reach the verified Orca runtime.');
    return response.result;
  }

  check(Object.keys(options).every(key => key === 'serviceTier'),
    'The configured profile has options this repair cannot reconcile.');
  const expected = effectiveOrcaOptions(desired);
  let catalog = await call('agentSession.options', { sessionId: session });
  for (const [key, value] of Object.entries(expected)) {
    const current = persisted();
    const stored = effectiveOrcaOptions(current.options);
    check(Object.keys(stored).every(id => Object.hasOwn(expected, id)),
      'The stored profile has options this repair cannot reconcile.');
    if (checkReadback(catalog, stored, key)) continue;
    check(stored[key] !== value, pending(key));
    verifyChoice(key, catalog, desktop.runtimeId);
    verifyPlan();
    check(isDeepStrictEqual(status(), desktop), 'Orca restarted before the profile update.');
    verifyLocalTarget(desktop.runtimeId);
    const handoff = await call('agentSession.handoffStatus', { sessionId: session });
    check(handoff.owner === 'native' && handoff.phase === 'idle', 'The chat is no longer owned by the idle native runtime.');
    const method = 'agentSession.setOption';
    const fields = { key, value };
    const envelope = { sessionId: session, expectedRuntimeFence: current.lease.runtimeFence,
      clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
      payloadFingerprint: structuredAgentSessionPayloadFingerprint({ method, sessionId: session, fields }) };
    try {
      const result = await call(method, { envelope, ...fields });
      check(result?.ok && effectiveOrcaOptions(persisted().options)[key] === expected[key], 'native refusal or missing saved readback');
    } catch (error) {
      throw new Error('Orca did not confirm persisting ' + key + ' ' + value + ': ' + error.message + '. Rerun startup before retrying.');
    }
    catalog = await call('agentSession.options', { sessionId: session });
    check(checkReadback(catalog, persisted().options ?? {}, key), pending(key));
  }
  verifyLocalTarget(desktop.runtimeId);
  const verified = verifyPlan();
  check(verified.action === 'bind' || verified.binding,
    'Startup has not verified the effective profile. Follow its guidance for the same chat.');
  console.log(JSON.stringify({ sessionId: session, provider, ...persisted().options }));
}

main().catch(error => { console.error(error.message + refusalAdvice); process.exitCode = 1; });`;
