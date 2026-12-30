import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export async function verifyPackagedStartup(execute, binary, target) {
  const help = execute(binary, ['startup', '--help'], target);
  const schema = execute(binary, ['startup', '--schema'], target);
  for (const surface of [help, schema]) {
    if (!surface.includes('ade') || !surface.includes('override-config-ade') || surface.includes('orca-plan')) {
      throw new Error('Packaged startup option contract differs');
    }
  }
  const workspace = join(target, 'startup-workspace');
  const config = join(workspace, 'i247.yaml');
  const trace = join(workspace, 'host.log');
  const desktop = join(workspace, 'desktop');
  const host = join(desktop, 'resources', 'bin', 'orca-ide');
  mkdirSync(workspace);
  execute('git', ['init', '-q'], workspace);
  writeFileSync(join(workspace, '.gitignore'), '/state/\n');
  mkdirSync(dirname(host), { recursive: true });
  writeFileSync(host, orcaFixture, { mode: 0o755 });
  const env = { ORCA_USER_DATA_PATH: workspace, ORCA_CLI_COMMAND: host, ORCA_AGENT_SESSION_ID: '', ORCA_TERMINAL_HANDLE: '',
    T3CODE_THREAD_ID: '', I247_SMOKE_ORCA_TRACE: trace, I247_SMOKE_ORCA_WORKSPACE: workspace };
  const removed = spawnSync(binary, ['startup', '--config', config, '--orca-plan', join(workspace, 'missing.json')],
    { cwd: workspace, encoding: 'utf8', env: { ...process.env, ...env } });
  if (removed.status !== 2 || !removed.stderr.includes("Unknown option '--orca-plan'") || existsSync(trace)) {
    throw new Error(`Packaged startup did not reject the removed option before host readback: ${removed.stderr}`);
  }
  writeFileSync(config, JSON.stringify({
    id: 'startup-smoke', version: 1, root: '.', context: {}, state: { directory: join(workspace, 'state') },
    profiles: { native: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'low', options: { serviceTier: 'priority' } } },
    roles: { supervisor: { profile: 'native', permissions: [] }, coordinator: { profile: 'native', permissions: ['config.operational'] } },
    topology: { entrypoint: 'supervisor', actors: { supervisor: { placement: 'standalone' }, coordinator: { placement: 'standalone' } } },
    scheduling: { command: ['t3'], schedules: { work: { enabled: true, owner: 'coordinator', audience: ['coordinator'], backend: 'ade',
      timing: { kind: 'interval', interval: '5m' }, contents: { kind: 'prompt', prompt: 'Read the board.' } } } },
    githubReadiness: { repository: 'outside/target', bodyWriter: 'publisher', requiredChecks: ['check'], testFixture: true },
  }));
  const dist = join(dirname(realpathSync(binary)), '../dist');
  const installation = execute(process.execPath, ['--input-type=module', '-e', initializeState(pathToFileURL(dist + '/').href), config], workspace, env).trim();
  const args = ['startup', '--config', config, '--ade', 'orca', '--format', 'json'];
  const pending = JSON.parse(execute(binary, args, workspace, env));
  if (pending.step !== 'owner-profiles' || pending.hostAction || pending.orcaPlan || !pending.prompt?.includes('approve')) {
    throw new Error(`Packaged startup bypassed initial profile approval: ${JSON.stringify(pending)}`);
  }
  const profile = JSON.parse(readFileSync(config, 'utf8')).profiles.native;
  execute(binary, ['state', 'approve-profiles', '--config', config, '--role', 'coordinator', '--session', 'controlled-operator',
    '--value', JSON.stringify({ coordinator: profile, supervisor: profile }), '--text', 'OWNER explicitly approves the packaged startup profiles'],
  workspace, env);
  writeFileSync(trace, '');
  const report = JSON.parse(execute(binary, args, workspace, env));
  const [ordinary, timed] = report.orcaPlan?.roles ?? [];
  if (report.planningHost?.caller.backend !== null || ordinary?.role !== 'supervisor' || ordinary.action !== 'launch'
    || !ordinary.next.includes("'--model' 'gpt-6.2-sol' '--effort' 'low'") || timed?.role !== 'coordinator' || !timed.next.includes('automations create')) {
    throw new Error(`Packaged startup did not guide both roles: ${JSON.stringify(report)}`);
  }
  const calls = readFileSync(trace, 'utf8').trim().split('\n');
  if (calls.join('|') !== 'status --environment|worktree list|agent list|agent launch --help|agent models|worktree list|automations list|automations create --help') {
    throw new Error(`Packaged startup host calls differ: ${calls.join(', ')}`);
  }
  const discovery = timed.next.match(/'--prompt' '(.+)'. Rerun/)?.[1].replaceAll(String.raw`'\''`, "'");
  if (!discovery?.startsWith('You are the coordinator role.')) throw new Error('Packaged timer discovery prompt missing');
  // The Linux probe discovers the native bundle beside the runtime executable.
  const desktopExecutable = join(desktop, 'node');
  copyFileSync(process.execPath, desktopExecutable);
  const client = join(desktop, 'resources', 'app.asar.unpacked/out/cli/runtime/client.js');
  mkdirSync(dirname(client), { recursive: true });
  writeFileSync(client, runtimeClientFixture);
  const runtime = spawn(desktopExecutable, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    await once(runtime, 'spawn', { signal: AbortSignal.timeout(5000) });
    if (process.platform === 'linux' && realpathSync('/proc/' + runtime.pid + '/exe') !== desktopExecutable) {
      throw new Error('Controlled Orca runtime executable differs from its fixture bundle');
    }
    verifyPackagedProfile(execute, binary, args, workspace, { ...env, I247_SMOKE_ORCA_INSTALLATION: installation,
      I247_SMOKE_ORCA_PID: String(runtime.pid), I247_SMOKE_ORCA_DISCOVERY: JSON.stringify(discovery),
      I247_SMOKE_ORCA_TRANSCRIPT: JSON.stringify({ kind: 'chat', orcaSessionId: 'timed-chat', entries: [{ role: 'user', text: discovery }] }),
    }, profile);
  } finally { runtime.kill(); }
}

function verifyPackagedProfile(execute, binary, args, workspace, env, profile) {
  const desired = { model: profile.model, effort: profile.effort, ...profile.options };
  const confirmed = { ...env, I247_SMOKE_ORCA_OPTIONS: JSON.stringify({ current: { ...desired, confirmed: Object.keys(desired) } }) };
  const db = new DatabaseSync(join(workspace, 'agent-session-domain.db'));
  try {
    db.exec('CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT)');
    const put = db.prepare('INSERT OR REPLACE INTO agent_session_records VALUES (?, ?)');
    const save = options => put.run('timed-chat', JSON.stringify({ sessionId: 'timed-chat', provider: 'codex', location: { workspaceId: 'fixture' }, options }));
    const inspect = options => JSON.parse(execute(binary, args, workspace, options)).orcaPlan.roles[1];
    save({ model: 'gpt-6.1-sol', effort: 'medium', serviceTier: 'standard' });
    const unconfirmed = { ...env, I247_SMOKE_ORCA_OPTIONS: JSON.stringify({ current: { ...desired, confirmed: ['model'] } }) };
    const repair = inspect(unconfirmed);
    if (repair.binding || repair.session?.sessionId !== 'timed-chat' || repair.automationId !== 'timed-automation'
      || !repair.next.includes("<<'NODE' && ") || !repair.next.includes('Keep automation timed-automation disabled')) {
      throw new Error('Packaged timed role did not provide executable repair on its exact chat: ' + JSON.stringify(repair));
    }
    save(desired);
    if (inspect(unconfirmed).action === 'bind') throw new Error('Packaged startup bound a chat with unconfirmed options');
    const verified = inspect(confirmed);
    const trace = readFileSync(env.I247_SMOKE_ORCA_TRACE, 'utf8').trim().split('\n');
    if (verified.action !== 'bind') {
      throw new Error('Packaged startup did not proceed after effective profile confirmation: '
        + JSON.stringify({ role: verified, trace: trace.slice(-12) }));
    }
    if (!trace.includes('agentSession.options timed-chat')) {
      throw new Error('Packaged startup did not read options for the exact Orca chat');
    }
  } finally {
    db.close();
  }
  verifyPackagedPrecheck(execute, binary, args[2], workspace, confirmed);
}

function verifyPackagedPrecheck(execute, binary, config, workspace, env) {
  const cli = env.ORCA_CLI_COMMAND;
  const dist = pathToFileURL(join(dirname(realpathSync(binary)), '../dist/') + '/').href;
  const prepare = `
    import { loadConfig } from '${dist}config/file.js';
    import { registerBinding } from '${dist}config/state/bindings.js';
    import { schedulePrecheck } from '${dist}ade/orca/schedule-precheck.js';
    const [file, cli] = process.argv.slice(1);
    const config = loadConfig(file);
    registerBinding(config, 'coordinator', 'timed-chat', 'Controlled package smoke fixture', undefined,
      { backend: 'orca', sessionId: 'timed-chat', surface: 'chat' });
    console.log(schedulePrecheck(config, 'work', cli));
  `;
  const command = execute(process.execPath, ['--input-type=module', '-e', prepare, config, cli],
    workspace, { ...env, I247_INVOKED_LAUNCHER: binary }).trim();
  const readback = join(workspace, 'enabled-timer.json');
  writeFileSync(readback, JSON.stringify({ automation: {
    id: 'timed-automation', workspaceId: 'fixture', workspaceMode: 'existing', agentId: 'codex',
    surface: 'chat', reuseSession: true, enabled: true, rrule: '*/5 * * * *', timezone: 'UTC',
    prompt: 'Read the board.', precheck: { command },
  } }));
  const observationEnv = { ...env, I247_SMOKE_ORCA_READBACK: readback };
  const record = `
    import { loadConfig } from '${dist}config/file.js';
    import { coreStore } from '${dist}config/state/core-store.js';
    import { portableOrcaReceipt } from '${dist}ade/orca/portable-schedule.js';
    import { saveObservation } from '${dist}schedules/schedule-observations.js';
    const [file, cli] = process.argv.slice(1);
    const config = loadConfig(file);
    const receipt = portableOrcaReceipt(config, coreStore(config).read(), 'work',
      config.scheduling.schedules.work, 'timed-chat', 'timed-chat', cli);
    if (!receipt?.enabled) throw new Error('Controlled enabled timer readback missing');
    saveObservation(config, receipt);
  `;
  execute(process.execPath, ['--input-type=module', '-e', record, config, cli],
    workspace, { ...observationEnv, I247_INVOKED_LAUNCHER: binary });
  const result = spawnSync('sh', ['-c', command], { cwd: workspace, encoding: 'utf8', env: { ...process.env, ...observationEnv } });
  if (result.status !== 0 || /ExperimentalWarning/.test(result.stdout + result.stderr)) {
    throw new Error(`Packaged timer precheck failed: ${result.stdout}${result.stderr}`);
  }
}

const initializeState = dist => `
import { loadConfig } from '${dist}config/file.js';
import { coreStore } from '${dist}config/state/core-store.js';
import { resumeOwnerStop } from '${dist}state/resume.js';
const config = loadConfig(process.argv[1]);
coreStore(config).initialize();
resumeOwnerStop(config, 'owner-resume:startup-smoke', 'Controlled package smoke fixture');
console.log(coreStore(config).read().installation.id);
`;

const orcaFixture = `#!/bin/sh
set -eu
case "$1 $2" in
  "status --environment") result='{"app":{"running":true,"pid":'"\${I247_SMOKE_ORCA_PID:-0}"'}, "runtime":{"state":"ready","reachable":true,"runtimeId":"fixture-runtime"}}' ;;
  "worktree list") result='{"truncated":false,"worktrees":[{"id":"fixture","path":"'$I247_SMOKE_ORCA_WORKSPACE'","hostId":"local","isArchived":false,"isBare":false}]}' ;;
  "agent list") result='{"truncated":false,"agents":[]}' ;;
  "agent launch")
    for flag in "$@"; do
      if [ "$flag" = "--help" ]; then
        printf 'agent launch --help\\n' >> "$I247_SMOKE_ORCA_TRACE"
        printf '%s\\n' '--surface --model --effort'
        exit 0
      fi
    done
    exit 1 ;;
  "agent models") result='{"agent":"codex","models":[{"id":"gpt-6.2-sol","efforts":[{"value":"low"}]}]}' ;;
  "agent read") result=$I247_SMOKE_ORCA_TRANSCRIPT ;;
  "agent show") result='{"kind":"chat","orcaSessionId":"timed-chat","places":[{"kind":"chat","hostId":"local","agent":"codex","worktreeId":"fixture"}]}' ;;
  "automations create")
    if [ "$3" = "--environment" ] && [ "$4" = "local" ] && [ "$5" = "--help" ]; then
      printf 'automations create --help\\n' >> "$I247_SMOKE_ORCA_TRACE"
      printf '%s\\n' '--name <name>' '--prompt <text>' '--provider <agent>' '--workspace <id>' \
        '--workspace-mode <mode>' '--disabled ' '--reuse-session ' '--trigger <schedule>' '--timezone <zone>'
      exit 0
    fi
    exit 1 ;;
  "automations list")
    if [ -n "\${I247_SMOKE_ORCA_INSTALLATION:-}" ]; then
      result='{"automations":[{"id":"timed-automation","name":"i247:'"$I247_SMOKE_ORCA_INSTALLATION"':coordinator"}]}'
    else result='{"automations":[]}'; fi ;;
  "automations show")
    if [ -n "\${I247_SMOKE_ORCA_READBACK:-}" ]; then result=$(cat "$I247_SMOKE_ORCA_READBACK")
    else result='{"automation":{"id":"timed-automation","workspaceId":"fixture","workspaceMode":"existing","agentId":"codex","surface":"chat","reuseSession":true,"enabled":false,"rrule":"*/5 * * * *","timezone":"UTC","prompt":'"$I247_SMOKE_ORCA_DISCOVERY"'}}'; fi ;;
  "automations runs") result='{"runs":[{"id":"manual","automationId":"timed-automation","status":"completed","trigger":"manual","chatSessionId":"timed-chat","sessionKind":"chat","workspaceId":"fixture"}]}' ;;
  *) exit 1 ;;
esac
printf '%s %s\\n' "$1" "$2" >> "$I247_SMOKE_ORCA_TRACE"
printf '{"ok":true,"result":%s}\\n' "$result"
`;


const runtimeClientFixture = `
const { appendFileSync } = require('node:fs');
module.exports.RuntimeClient = class {
  async call(method, params, options) {
    const runtimeId = 'fixture-runtime';
    const selected = options.requestSelection.paramsForStatus({ runtimeId });
    if (method !== 'agentSession.options' || params.sessionId !== 'timed-chat' || selected !== params) {
      throw new Error('Unexpected smoke runtime read or mutation');
    }
    appendFileSync(process.env.I247_SMOKE_ORCA_TRACE, method + ' ' + params.sessionId + '\\n');
    return { ok: true, _meta: { runtimeId }, result: JSON.parse(process.env.I247_SMOKE_ORCA_OPTIONS) };
  }
};
`;
