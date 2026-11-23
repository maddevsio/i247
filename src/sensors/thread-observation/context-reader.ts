import type { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { observationInput, type ObservationInput } from './input.js';

const prefix = 'orchestration_v2_projection_';
const columns = {
  threads: ['thread_id', 'active_provider_thread_id'],
  provider_threads: ['provider_thread_id', 'thread_id', 'provider', 'payload_json'],
  provider_turns: ['provider_turn_id', 'thread_id', 'provider_thread_id', 'node_id', 'run_attempt_id', 'payload_json'],
  run_attempts: ['attempt_id', 'thread_id', 'run_id', 'root_node_id', 'provider_thread_id', 'payload_json'],
  runs: ['run_id', 'thread_id', 'provider_thread_id'],
};
const identity = z.object({ providerThreadId: z.string().min(1), provider: z.string().min(1), nativeId: z.string().min(1) });

function inspectSchema(db: DatabaseSync) {
  for (const [table, expected] of Object.entries(columns)) {
    const actual = db.prepare(`PRAGMA table_info(${prefix}${table})`).all().map(row => row.name);
    if (!expected.every(column => actual.includes(column))) throw new Error('Unsupported context schema');
  }
}

function activeIdentity(db: DatabaseSync, thread: string) {
  return identity.parse(db.prepare(`SELECT p.provider_thread_id AS providerThreadId, p.provider,
    json_extract(p.payload_json,'$.nativeThreadRef.nativeId') AS nativeId
    FROM ${prefix}threads t JOIN ${prefix}provider_threads p
    ON p.provider_thread_id=t.active_provider_thread_id AND p.thread_id=t.thread_id
    WHERE t.thread_id=?`).get(thread));
}

function contextRows(db: DatabaseSync, thread: string, active: z.infer<typeof identity>) {
  return db.prepare(`SELECT t.provider_turn_id AS providerTurnId, t.node_id AS rootNodeId,
    a.attempt_id AS attemptId, a.run_id AS runId,
    json_extract(t.payload_json,'$.nativeTurnRef.nativeId') AS nativeTurnId,
    json_extract(t.payload_json,'$.tokenUsage') AS usage
    FROM ${prefix}provider_turns t JOIN ${prefix}run_attempts a
      ON a.attempt_id=t.run_attempt_id AND a.thread_id=t.thread_id
      AND a.provider_thread_id=t.provider_thread_id AND a.root_node_id=t.node_id
    JOIN ${prefix}runs r ON r.run_id=a.run_id AND r.thread_id=t.thread_id AND r.provider_thread_id=t.provider_thread_id
    WHERE t.thread_id=? AND t.provider_thread_id=?
      AND json_extract(a.payload_json,'$.nativeThreadId')=?
      AND json_extract(t.payload_json,'$.id')=t.provider_turn_id
      AND json_extract(t.payload_json,'$.providerThreadId')=t.provider_thread_id
      AND json_extract(t.payload_json,'$.nodeId')=t.node_id
      AND json_extract(t.payload_json,'$.runAttemptId')=a.attempt_id
      AND json_extract(t.payload_json,'$.nativeTurnRef.driver')=?
      AND json_extract(t.payload_json,'$.nativeTurnRef.strength')='strong'
      AND json_extract(t.payload_json,'$.tokenUsage') IS NOT NULL
    ORDER BY julianday(json_extract(t.payload_json,'$.tokenUsage.updatedAt')) DESC, t.provider_turn_id LIMIT 1`)
    .all(thread, active.providerThreadId, active.nativeId, active.provider);
}

function snapshot(db: DatabaseSync, threadId: string): ObservationInput['context'] {
  inspectSchema(db);
  const active = activeIdentity(db, threadId);
  const rows = contextRows(db, threadId, active);
  const turns = rows.map(row => {
    const tokenUsage: unknown = JSON.parse(String(row.usage));
    return { ...row, threadId, providerThreadId: active.providerThreadId, nativeThreadId: active.nativeId, payload: { tokenUsage } };
  });
  const attempts = rows.map(row => ({ ...row, threadId, providerThreadId: active.providerThreadId, nativeThreadId: active.nativeId }));
  return observationInput.shape.context.parse({ source: 'T3 readonly provider-turn tokenUsage; host receipt',
    provider: active.provider, supported: true, schemaSupported: true,
    activeProviderThreadId: active.providerThreadId, nativeThreadId: active.nativeId, compactionObservedAt: null,
    turns, attempts, runs: rows.map(row => ({ runId: row.runId, threadId })) });
}

/** Caller path only. A read transaction pins identity and telemetry; no history or auth tables are read. */
export function readContextSnapshot(path: string, threadId: string) {
  let db: DatabaseSync | undefined;
  try {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    db = new DatabaseSync(path, { readOnly: true });
    db.exec('PRAGMA query_only=ON; BEGIN');
    return { context: snapshot(db, threadId), reason: 'Provider last-reported occupancy; compaction/live occupancy unproven' };
  } catch {
    return { context: null, reason: 'Context source unavailable, incompatible, identity uncertain or bounded snapshot incomplete' };
  } finally { db?.close(); }
}
