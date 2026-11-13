import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { commandReceipt, finishCommand } from './command-receipt.js';
import { bodyStateSchema } from './github-body.js';
import { digest } from './github-requirements.js';
import { migrationManifest, type MigrationManifest } from './metadata-plan.js';
import { publishNativeBatch, verifyNativeBatch } from './native-write.js';
import { cleanupMigration, verifyMigrationCleanup, preflightMigrationSource } from './metadata-cleanup.js';
import { acquireLock } from './node-lock.js';
import { verifyMigrationNative } from './metadata-native.js';
import { VerbRefusal } from './verb-refusal.js';

const journalSchema = z.object({ manifest: migrationManifest, mode: z.enum(['apply', 'rollback']), receipt: bodyStateSchema.shape.requests.element.refine(receipt => receipt.command !== undefined) });

/** The shared receipt records start before effects; retries derive progress from native readback. */
export function executeMigration(path: string, manifest: MigrationManifest, actor: Actor, rollback = false) {
  mkdirSync(dirname(path), { recursive: true });
  const release = acquireLock(path.replace(/\.(?:apply|rollback|journal)$/, '') + '.lock.d');
  if (!release) throw new VerbRefusal('Native metadata journal busy; explicitly retry the same command');
  try { return executeJournal(path, migrationManifest.parse(manifest), actor, rollback); } finally { release(); }
}

function executeJournal(path: string, manifest: MigrationManifest, actor: Actor, rollback: boolean) {
  const mode = rollback ? 'rollback' as const : 'apply' as const;
  const receipt = commandReceipt(actor, { verb: 'metadata-migrate', issue: 0, pr: null, head: null, alias: actor.role,
    recovery: 'Retry the original approved metadata-migrate command.' }, { manifest, mode }, new Date().toISOString());
  let journal;
  try { journal = journalSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    journal = { manifest, mode, receipt };
    writeFileSync(path, JSON.stringify(journal), { flag: 'wx', mode: 0o600, flush: true });
  }
  if (journal.receipt.digest !== receipt.digest || JSON.stringify(journal.manifest) !== JSON.stringify(manifest) || journal.mode !== mode) throw new VerbRefusal('Migration journal binding mismatch');
  if (journal.receipt.command!.finishedAt !== null) {
    verifyCompletedMigration(manifest, rollback);
    return { mode, completed: manifest.operations.length + manifest.items.length, digest: digest(manifest) };
  }
  preflightSources(manifest);
  verifyMigrationNative(manifest, 'progress');
  if (rollback) for (const item of manifest.items) cleanupMigration(item, manifest.repository, true);
  publishNativeBatch(manifest, rollback);
  if (!rollback) for (const item of manifest.items) {
    verifyMigrationNative(manifest, 'after', item.id);
    cleanupMigration(item, manifest.repository, false);
  }
  verifyMigrationNative(manifest, rollback ? 'before' : 'after');
  for (const item of manifest.items) verifyMigrationCleanup(item, rollback, manifest.repository);
  finishCommand(journal.receipt, new Date().toISOString(), 0);
  writeFileSync(path + '.tmp', JSON.stringify(journal), { mode: 0o600, flush: true });
  renameSync(path + '.tmp', path);
  return { mode, completed: manifest.operations.length + manifest.items.length, digest: digest(manifest) };
}

function preflightSources(manifest: MigrationManifest) {
  const affected = new Set(manifest.operations.flatMap(operation => operation.kind === 'parent' || operation.kind === 'dependency'
    ? [operation.issue, operation.from, operation.to] : [operation.issue]));
  for (const item of manifest.items) {
    if (affected.has(item.id) || item.beforeBody !== item.afterBody || item.removeLabels.length) preflightMigrationSource(item, manifest.repository);
  }
}

function verifyCompletedMigration(manifest: MigrationManifest, rollback: boolean) {
  verifyNativeBatch(manifest, rollback);
  verifyMigrationNative(manifest, rollback ? 'before' : 'after');
  for (const item of manifest.items) verifyMigrationCleanup(item, rollback, manifest.repository);
}
