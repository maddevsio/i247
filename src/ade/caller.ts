import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { z } from 'zod';
import { probe } from '../onboarding/process.js';
import { cliCommand } from '../runtime/cli-command.js';

export type Caller =
  | { backend: null; sessionId: null; reason?: string }
  | { backend: 't3'; sessionId: string }
  | { backend: 'orca'; sessionId: string; send: string | false };

const deadlineMs = 3000;
const thread = z.object({ thread: z.object({
  threadId: z.string(), archived: z.literal(false), deletedAt: z.null().optional(),
}) });
const orca = z.object({ ok: z.literal(true), result: z.object({
  runtime: z.object({ state: z.literal('ready'), reachable: z.literal(true) }),
  caller: z.object({ live: z.literal(true), orcaSessionId: z.string() }).optional(),
}) });
const unavailable = (reason: string): Caller => ({ backend: null, sessionId: null, reason });

function decoded(value: string | undefined): unknown {
  try { return value === undefined ? undefined : JSON.parse(value); }
  catch { return undefined; }
}

function executable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch { return false; }
}

export function orcaExecutable(env: NodeJS.ProcessEnv) {
  const onPath = (name: string) => (env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => resolve(dir, name));
  const linux = process.platform === 'linux';
  const override = env.ORCA_CLI_COMMAND?.trim();
  const explicit = override && !(linux && override === 'orca') ? explicitCandidates(override, onPath) : [];
  const shim = join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'orca', 'linux-orca-cli-shim', 'orca-ide');
  return [...explicit, ...onPath('orca-ide'), ...(linux ? [shim] : [])].find(executable);
}

function explicitCandidates(override: string, onPath: (name: string) => string[]) {
  return override.includes('/') ? [resolve(override)] : onPath(override);
}

function orcaCaller(marker: string, env: NodeJS.ProcessEnv): Caller {
  const command = orcaExecutable(env);
  if (!command) return unavailable('Orca IDE CLI is unavailable. Register or reinstall the Orca CLI.');
  const parsed = orca.safeParse(decoded(probe(command, ['status', '--environment', 'local', '--json'], process.cwd(), deadlineMs)));
  if (!parsed.success) return unavailable('Orca runtime readiness could not be verified. Open Orca and re-register the CLI if its AppImage shim is stale.');
  const normalize = (id: string) => id.replace(/^orca_session_id:/, '');
  const sessionId = normalize(marker);
  const caller = parsed.data.result.caller;
  if (!sessionId || !caller || normalize(caller.orcaSessionId) !== sessionId) return unavailable('Orca did not confirm the advertised live native chat.');
  const help = probe(command, ['agent', 'send', '--environment', 'local', '--help'], process.cwd(), deadlineMs);
  return { backend: 'orca', sessionId, send: help && /Usage:.*agent send <id> <text>/.test(help) && help.includes('--environment') ? command : false };
}

export function resolveCaller(env = process.env): Caller {
  const t3 = env.T3CODE_THREAD_ID?.trim();
  const session = env.ORCA_AGENT_SESSION_ID?.trim();
  const terminal = env.ORCA_TERMINAL_HANDLE?.trim();
  if (t3 && (session || terminal)) return unavailable('Conflicting T3 and Orca caller indicators.');
  if (terminal) return unavailable('Orca terminal caller placement is unverified.');
  if (session) return orcaCaller(session, env);
  if (!t3) return { backend: null, sessionId: null };
  const [command] = cliCommand(['t3']);
  const parsed = thread.safeParse(decoded(probe(command, ['thread', 'show', t3, '--json', '--messages', '0'], process.cwd(), deadlineMs)));
  if (!parsed.success || parsed.data.thread.threadId !== t3) return unavailable('T3 did not confirm the advertised available thread.');
  return { backend: 't3', sessionId: t3 };
}
