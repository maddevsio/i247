import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export function verifyPackagedStartup(execute, binary, target, fakeBin) {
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
  const host = join(fakeBin, 'orca-ide');
  mkdirSync(workspace);
  execute('git', ['init', '-q'], workspace);
  writeFileSync(join(workspace, '.gitignore'), '/state/\n');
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
  if (calls.join('|') !== 'status --environment|worktree list|agent list|agent launch --help|agent models|worktree list|automations list') {
    throw new Error(`Packaged startup host calls differ: ${calls.join(', ')}`);
  }
  verifyPackagedProfile(execute, binary, args, workspace, { ...env, I247_SMOKE_ORCA_INSTALLATION: installation });
}

function verifyPackagedProfile(execute, binary, args, workspace, env) {
  const db = new DatabaseSync(join(workspace, 'agent-session-domain.db'));
  try {
    db.exec('CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT)');
    const put = db.prepare('INSERT OR REPLACE INTO agent_session_records VALUES (?, ?)');
    const save = options => put.run('timed-chat', JSON.stringify({ sessionId: 'timed-chat', provider: 'codex', location: { workspaceId: 'fixture' }, options }));
    const inspect = () => JSON.parse(execute(binary, args, workspace, env)).orcaPlan.roles[1];
    save({ model: 'gpt-6.1-sol', effort: 'medium', serviceTier: 'standard' });
    const repair = inspect();
    if (repair.binding || repair.session?.sessionId !== 'timed-chat' || repair.automationId !== 'timed-automation'
      || !repair.next.includes("<<'NODE' && ") || !repair.next.includes('Keep automation timed-automation disabled')) {
      throw new Error('Packaged timed role did not provide executable repair on its exact chat: ' + JSON.stringify(repair));
    }
    save({ model: 'gpt-6.2-sol', effort: 'low', serviceTier: 'priority' });
    if (inspect().action !== 'bind') throw new Error('Packaged startup did not proceed after stored profile parity');
  } finally {
    db.close();
  }
  verifyPackagedPrecheck(execute, binary, args[2], workspace, env);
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
  "status --environment") result='{"runtime":{"state":"ready","reachable":true}}' ;;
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
  "agent show") result='{"kind":"chat","orcaSessionId":"timed-chat","places":[{"kind":"chat","hostId":"local","agent":"codex","worktreeId":"fixture"}]}' ;;
  "automations list")
    if [ -n "\${I247_SMOKE_ORCA_INSTALLATION:-}" ]; then
      result='{"automations":[{"id":"timed-automation","name":"i247:'"$I247_SMOKE_ORCA_INSTALLATION"':coordinator"}]}'
    else result='{"automations":[]}'; fi ;;
  "automations show")
    if [ -n "\${I247_SMOKE_ORCA_READBACK:-}" ]; then result=$(cat "$I247_SMOKE_ORCA_READBACK")
    else result='{"automation":{"id":"timed-automation","workspaceId":"fixture","workspaceMode":"existing","agentId":"codex","surface":"chat","reuseSession":true,"enabled":false,"rrule":"*/5 * * * *","timezone":"UTC","prompt":"Discovery"}}'; fi ;;
  "automations runs") result='{"runs":[{"id":"manual","automationId":"timed-automation","status":"completed","trigger":"manual","chatSessionId":"timed-chat","sessionKind":"chat"}]}' ;;
  *) exit 1 ;;
esac
printf '%s %s\\n' "$1" "$2" >> "$I247_SMOKE_ORCA_TRACE"
printf '{"ok":true,"result":%s}\\n' "$result"
`;
