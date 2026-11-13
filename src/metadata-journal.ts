import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { digest } from './github-requirements.js';
import { migrationManifest, type MigrationManifest } from './metadata-plan.js';
import { readNativeIssue } from './native-read.js';
import { nativeOperationState, applyNativeOperation } from './native-write.js';
import { cleanupMigration, verifyMigrationCleanup, preflightMigrationSource } from './metadata-cleanup.js';
import { acquireLock } from './node-lock.js';
import { VerbRefusal } from './verb-refusal.js';

const journalSchema = z.object({ manifest: migrationManifest, digest: z.string(), mode: z.enum(['apply', 'rollback']), session: z.string(), completed: z.array(z.number().int().nonnegative()), pending: z.number().int().nonnegative().nullable() });

export function saveMigrationPlan(path: string, manifest: MigrationManifest) {
  manifest = migrationManifest.parse(manifest);
  mkdirSync(dirname(path), { recursive: true });
  const expected = digest(manifest);
  try { writeFileSync(path, JSON.stringify({ manifest, digest: expected }, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    loadMigrationPlan(path, expected);
  }
  return expected;
}

export function loadMigrationPlan(path: string, expectedDigest: string) {
  const plan = z.object({ manifest: migrationManifest, digest: z.string() }).parse(JSON.parse(readFileSync(path, 'utf8')));
  if (plan.digest !== expectedDigest || digest(plan.manifest) !== expectedDigest) throw new VerbRefusal('Migration plan digest mismatch; use the approved dry-run digest');
  return plan.manifest;
}

/** Every intended external step is flushed before execution. Retries always observe desired state. */
export function executeMigration(path: string, manifest: MigrationManifest, session: string, rollback = false) {
  mkdirSync(dirname(path), { recursive: true });
  const release = acquireLock(path.replace(/\.(?:apply|rollback|journal)$/, '') + '.lock.d');
  if (!release) throw new VerbRefusal('Native metadata journal busy; explicitly retry the same command');
  try { return executeJournal(path, manifest, session, rollback); } finally { release(); }
}

function executeJournal(path: string, manifest: MigrationManifest, session: string, rollback: boolean) {
  manifest = migrationManifest.parse(manifest);
  const mode = rollback ? 'rollback' as const : 'apply' as const;
  const binding = { manifest, digest: digest(manifest), mode, session };
  let journal;
  try { journal = journalSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    mkdirSync(dirname(path), { recursive: true });
    journal = { ...binding, completed: [] as number[], pending: null as number | null };
    writeFileSync(path, JSON.stringify(journal), { flag: 'wx', mode: 0o600, flush: true });
  }
  if (journal.digest !== binding.digest || journal.mode !== mode || journal.session !== session || JSON.stringify(journal.manifest) !== JSON.stringify(manifest)) throw new VerbRefusal('Migration journal binding mismatch');
  const operations = rollback ? [...manifest.operations].reverse().map(operation => ({ ...operation, from: operation.to, to: operation.from })) : manifest.operations;
  preflightSources(manifest);
  const steps = [
    ...operations.map(operation => () => {
      const target = manifest.targets[operation.issue];
      if (!target) throw new VerbRefusal('Migration operation target missing from approved plan');
      if (target.repository !== manifest.repository) throw new VerbRefusal('Migration mutation target outside configured repository');
      return applyNativeOperation(target.repository, target.number, operation);
    }),
    ...manifest.items.map(item => () => cleanupMigration(item, manifest.repository, rollback)),
  ];
  // On rollback restore source representation before removing native facts.
  if (rollback) steps.push(...steps.splice(0, operations.length));
  for (const [index, step] of steps.entries()) {
    if (journal.completed.includes(index)) continue;
    journal.pending = index;
    saveJournal(path, journal);
    if (index >= operations.length && !rollback) verifyNative(operations, manifest);
    step();
    journal.completed.push(index); journal.pending = null;
    saveJournal(path, journal);
  }
  verifyNative(operations, manifest);
  for (const item of manifest.items) verifyMigrationCleanup(item, rollback, manifest.repository);
  return { mode, completed: journal.completed.length, digest: journal.digest };
}

function verifyNative(operations: MigrationManifest['operations'], manifest: MigrationManifest) {
  const latest = new Map<string, MigrationManifest['operations'][number]>();
  for (const operation of operations) {
    const edge = operation.kind === 'dependency' ? operation.to ?? operation.from : operation.field ?? '';
    latest.set(`${operation.issue}/${operation.kind}/${edge}`, operation);
  }
  for (const operation of latest.values()) {
    const target = manifest.targets[operation.issue];
    if (!target || nativeOperationState(readNativeIssue(target.repository, target.number), operation) !== 'done') throw new VerbRefusal('Migration native verification failed; reconcile before cleanup');
  }
}

function saveJournal(path: string, journal: unknown) {
  writeFileSync(path + '.tmp', JSON.stringify(journal), { mode: 0o600, flush: true });
  renameSync(path + '.tmp', path);
}

function preflightSources(manifest: MigrationManifest) {
  const affected = new Set(manifest.operations.flatMap(operation => operation.kind === 'parent' || operation.kind === 'dependency'
    ? [operation.issue, operation.from, operation.to] : [operation.issue]));
  for (const item of manifest.items) {
    if (affected.has(item.id) || item.beforeBody !== item.afterBody || item.removeLabels.length) preflightMigrationSource(item, manifest.repository);
  }
}
