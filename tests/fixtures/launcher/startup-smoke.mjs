import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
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
  const env = { ORCA_CLI_COMMAND: host, ORCA_AGENT_SESSION_ID: '', ORCA_TERMINAL_HANDLE: '',
    T3CODE_THREAD_ID: '', I247_SMOKE_ORCA_TRACE: trace, I247_SMOKE_ORCA_WORKSPACE: workspace };
  const removed = spawnSync(binary, ['startup', '--config', config, '--orca-plan', join(workspace, 'missing.json')],
    { cwd: workspace, encoding: 'utf8', env: { ...process.env, ...env } });
  if (removed.status !== 2 || !removed.stderr.includes("Unknown option '--orca-plan'") || existsSync(trace)) {
    throw new Error(`Packaged startup did not reject the removed option before host readback: ${removed.stderr}`);
  }
  writeFileSync(config, JSON.stringify({
    id: 'startup-smoke', version: 1, root: '.', context: {}, state: { directory: join(workspace, 'state') },
    profiles: { native: { provider: 'codex', model: 'configured' } },
    roles: { supervisor: { profile: 'native', permissions: [] }, coordinator: { profile: 'native', permissions: [] } },
    topology: { entrypoint: 'supervisor', actors: { supervisor: { placement: 'standalone' }, coordinator: { placement: 'standalone' } } },
    scheduling: { command: ['t3'], schedules: { work: { enabled: true, owner: 'coordinator', audience: ['coordinator'], backend: 'ade',
      timing: { kind: 'interval', interval: '5m' }, contents: { kind: 'prompt', prompt: 'Read the board.' } } } },
  }));
  const dist = join(dirname(realpathSync(binary)), '../dist');
  execute(process.execPath, ['--input-type=module', '-e', initializeState(pathToFileURL(dist + '/').href), config], workspace, env);
  const report = JSON.parse(execute(binary, ['startup', '--config', config, '--ade', 'orca', '--format', 'json'], workspace, env));
  const [ordinary, timed] = report.orcaPlan?.roles ?? [];
  if (report.planningHost?.caller.backend !== null || ordinary?.role !== 'supervisor' || ordinary.action !== 'launch'
    || !ordinary.next.includes('agent launch') || timed?.role !== 'coordinator' || !timed.next.includes('automations create')) {
    throw new Error(`Packaged startup did not guide both roles: ${JSON.stringify(report)}`);
  }
  const calls = readFileSync(trace, 'utf8').trim().split('\n');
  if (calls.join('|') !== 'status --environment|worktree list|agent list|agent launch --help|worktree list|automations list') {
    throw new Error(`Packaged startup host calls differ: ${calls.join(', ')}`);
  }
}

const initializeState = dist => `
import { loadConfig } from '${dist}config/file.js';
import { coreStore } from '${dist}config/state/core-store.js';
import { resumeOwnerStop } from '${dist}state/resume.js';
const config = loadConfig(process.argv[1]);
coreStore(config).initialize();
resumeOwnerStop(config, 'owner-resume:startup-smoke', 'Controlled package smoke fixture');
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
        printf '%s\\n' '--surface'
        exit 0
      fi
    done
    exit 1 ;;
  "automations list") result='{"automations":[]}' ;;
  *) exit 1 ;;
esac
printf '%s %s\\n' "$1" "$2" >> "$I247_SMOKE_ORCA_TRACE"
printf '{"ok":true,"result":%s}\\n' "$result"
`;
