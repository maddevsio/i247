import type { inspectOrcaStartup } from './startup-observation.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { loadSqlite } from '../../runtime/sqlite.js';

const record = z.object({
  sessionId: z.string(), provider: z.string(),
  location: z.object({ workspaceId: z.string() }),
  options: z.object({ model: z.string(), effort: z.string().optional() }).catchall(z.unknown()),
});

export function orcaChatProfile(sessionId: string, workspaceId: string) {
  const directory = process.env.ORCA_USER_DATA_PATH ?? process.env.ORCA_DEV_USER_DATA_PATH
    ?? defaultOrcaDirectory();
  const sqlite = loadSqlite();
  let db: import('node:sqlite').DatabaseSync | undefined;
  try {
    db = sqlite && new sqlite.DatabaseSync(join(directory, 'agent-session-domain.db'), { readOnly: true });
    const row = db?.prepare('SELECT record_json FROM agent_session_records WHERE session_id = ?').get(sessionId);
    const actual = record.parse(JSON.parse(String(row?.record_json)));
    if (actual.sessionId !== sessionId || actual.location.workspaceId !== workspaceId) return;
    const { model, effort, ...options } = actual.options;
    return { provider: actual.provider, model, ...(effort && { effort }), ...(Object.keys(options).length && { options }) };
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

function defaultOrcaDirectory() {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'orca');
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'orca');
}

// Also embedded in the standalone startup repair command.
export function effectiveOrcaOptions(options: Record<string, unknown> = {}) {
  return Object.fromEntries(Object.entries(options).filter(([key, value]) => key !== 'serviceTier' || value !== 'default'));
}

type Profile = { provider: string; model: string; effort?: string; options?: Record<string, unknown> };

export function matchesOrcaProfile(observed: Profile | undefined, configured: Profile) {
  if (!observed) return false;
  const { options: saved, ...actual } = observed;
  const { options: desired, ...expected } = configured;
  return isDeepStrictEqual(actual, expected)
    && isDeepStrictEqual(effectiveOrcaOptions(saved), effectiveOrcaOptions(desired));
}

export function observeOrcaChatProfile(host: ReturnType<typeof inspectOrcaStartup>, id: string, workspace: string, desired: Profile) {
  const chat = host.chat(id);
  if (chat?.orcaSessionId !== id || chat.places[0].worktreeId !== workspace || chat.places[0].agent !== desired.provider) return;
  const profile = orcaChatProfile(id, workspace);
  return { profile, matches: matchesOrcaProfile(profile, desired) };
}
