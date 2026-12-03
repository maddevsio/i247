import { constants, closeSync, existsSync, lstatSync, linkSync, openSync, rmSync } from 'node:fs';
import { dirname, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { requireStoppedWriters } from '../config/state/state-admission.js';
import { coreStore } from '../config/state/core-store.js';
import { safePath } from '../config/state/state-path.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import migration from './work-migrations/0001-checkpoint.js';

const checkpoint = z.object({
  run: z.string().min(1), issue: z.int().positive(), pr: z.int().positive(),
  repository: z.string().min(1), head: z.string().regex(/^[a-f0-9]{40}$/),
  thread: z.string().min(1), environment: z.string().min(1), progress: z.string(),
});
const archiveRevision = 15;
const publicModeBits = constants.S_IRWXG | constants.S_IRWXO;
const privateFileMode = constants.S_IRUSR | constants.S_IWUSR;
const checkpoints = checkpoint.array();
const decisionsSchema = z.array(z.record(z.string(), z.json()));
const progressSchema = z.json();
const receipt = checkpoint.extend({ progress: progressSchema, decisions: decisionsSchema });
const selectionSchema = z.object({ pr: z.coerce.number().pipe(githubNumberSchema), sha: commitShaSchema });
const optionalSelection = selectionSchema.optional();
type Selection = { pr: unknown; sha: unknown };
const candidateQuery = `
  SELECT candidate.run, assignment.issue, candidate.repository, candidate.pr, candidate.head,
         implementer.thread, implementer.environment, COALESCE(checkpoint.progress, 'null') AS progress
  FROM workflow_candidate AS candidate
  LEFT JOIN workflow_assignment AS assignment USING (run)
  LEFT JOIN workflow_implementer AS implementer USING (run)
  LEFT JOIN workflow_queue_checkpoint AS checkpoint USING (run)
  WHERE (? IS NULL AND checkpoint.run IS NOT NULL) OR (candidate.pr = ? AND candidate.head = ?)
  ORDER BY candidate.run
`;

function openDatabase(path: string, readOnly: boolean) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  return new DatabaseSync(path, { readOnly });
}

function boundedDatabase(config: FactoryConfig, path: string) {
  const info = lstatSync(safePath(path));
  if (!info.isFile() || info.size > config.state.maxAreaBytes || (info.mode & publicModeBits)) {
    throw new VerbRefusal('Work receipts require a private, bounded SQLite file');
  }
  if (['-wal', '-shm', '-journal'].some(suffix => existsSync(safePath(path + suffix)))) {
    throw new VerbRefusal('Use a standalone SQLite backup after observing old writers stopped');
  }
  return openDatabase(path, true);
}

function archivedReceipts(config: FactoryConfig, path: string, selection?: z.infer<typeof selectionSchema>) {
  const db = boundedDatabase(config, path);
  try {
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1 ||
        db.prepare('SELECT revision FROM workflow_schema WHERE id = 1').get()?.revision !== archiveRevision) {
      throw new VerbRefusal('Unsupported archived work schema; preserve the source');
    }
    const decisions = db.prepare('SELECT * FROM workflow_revision_decision WHERE run = ? AND head = ? ORDER BY purpose');
    const pr = selection?.pr ?? null;
    const rows = checkpoints.parse(db.prepare(candidateQuery).all(pr, pr, selection?.sha ?? null));
    if (selection && rows.length !== 1) throw new VerbRefusal('Archived PR and head must select exactly one work receipt');
    return rows.map(row => ({
      ...row, progress: progressSchema.parse(JSON.parse(row.progress)), decisions: decisionsSchema.parse(decisions.all(row.run, row.head)),
    }));
  } finally { db.close(); }
}

function readReceipts(config: FactoryConfig, path: string, installation: string) {
  const db = boundedDatabase(config, path);
  try {
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1) throw new VerbRefusal('Unsupported work receipt schema');
    if (db.prepare('SELECT id FROM installation').get()?.id !== installation) throw new VerbRefusal('Foreign work receipt installation');
    const rows = db.prepare('SELECT receipt FROM checkpoint ORDER BY run').all();
    return rows.map(row => receipt.parse(JSON.parse(String(row.receipt))));
  } finally { db.close(); }
}

function createReceipts(config: FactoryConfig, path: string, installation: string, receipts: ReturnType<typeof archivedReceipts>) {
  const temporary = safePath(path + '.' + randomUUID());
  closeSync(openSync(temporary, 'wx', privateFileMode));
  try {
    const db = openDatabase(temporary, false);
    try {
      db.exec('BEGIN');
      db.exec(migration);
      db.prepare('INSERT INTO installation VALUES (?)').run(installation);
      const insert = db.prepare('INSERT INTO checkpoint VALUES (?, ?)');
      for (const entry of receipts) insert.run(entry.run, JSON.stringify(entry));
      db.exec('COMMIT');
    } finally { db.close(); }
    boundedDatabase(config, temporary).close();
    linkSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
}

/** Recover only interrupted checkpoints. The receipt is evidence for readback, never authority to resume. */
export function workReceipts(config: FactoryConfig, target: string, source?: string, selected?: Selection) {
  if (!target) throw new VerbRefusal('Select the private work receipt file with --value');
  const path = safePath(target);
  const store = coreStore(config);
  if (path === store.directory || path.startsWith(store.directory + sep) || lstatSync(dirname(path)).mode & publicModeBits) {
    throw new VerbRefusal('Keep the work receipt file outside managed state in a private backup directory');
  }
  if (source === undefined) {
    const state = store.read();
    if (state?.lifecycle !== 'initialized') throw new VerbRefusal('Initialize or restore managed state before reading work receipts');
    return readReceipts(config, path, state.installation.id);
  }
  return store.update(state => {
    if (state?.lifecycle !== 'initialized' || !state.stop?.active) throw new VerbRefusal('Record OWNER STOP before recovering work receipts');
    requireStoppedWriters(state);
    const receipts = archivedReceipts(config, safePath(source), optionalSelection.parse(selected));
    if (receipts.some(row => row.repository !== config.githubReadiness?.repository)) throw new VerbRefusal('Archived work receipts belong to another repository');
    const installation = state.installation.id;
    if (existsSync(path)) {
      const existing = readReceipts(config, path, installation);
      if (JSON.stringify(existing) !== JSON.stringify(receipts)) throw new VerbRefusal('Different work receipts already exist; preserve both sources');
    } else createReceipts(config, path, installation, receipts);
    return receipts;
  });
}
