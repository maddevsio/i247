import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { readManagement, type WorkflowAssignment, type WorkflowCandidate } from '../runtime/management-state.js';
import { ciSnapshot } from './ci.js';

export const ciCarryoverSchema = z.object({
  sourceHead: commitShaSchema, sourceBase: commitShaSchema, sourceRun: z.url(),
});
export type CiCarryover = z.infer<typeof ciCarryoverSchema>;

function canCarryCi(config: FactoryConfig) {
  return config.workflow?.management !== undefined && config.delivery.freshness === 'head-contains-base'
    && config.delivery.carryCiAcrossCleanBaseMerge === true;
}

/** Allow only a single, exact two-parent merge of the current base. */
export function proveCleanBaseMerge(root: string, source: string, head: string, base: string, timeout: number) {
  const git = (...args: string[]) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: root, timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    if (git('show', '-s', '--format=%P', head).trim() !== `${source} ${base}`) return null;
    const sourceBase = commitShaSchema.parse(git('merge-base', '--all', source, base).trim());
    if (sourceBase === source || sourceBase === base) return null;
    const paths = (to: string) => git('diff', '--name-only', '--no-renames', '-z', sourceBase, to, '--').split('\0').filter(Boolean);
    const taskPaths = new Set(paths(source));
    if (!taskPaths.size || paths(base).some(path => taskPaths.has(path))) return null;
    const patchIdentity = (from: string, to: string) => git('diff-tree', '-r', '--raw', '--no-abbrev', '--no-commit-id', '--no-renames', '-z', from, to);
    if (patchIdentity(sourceBase, source) !== patchIdentity(base, head)) return null;
    const merged = git('merge-tree', '--write-tree', '--no-messages', source, base).trim();
    return merged === git('rev-parse', `${head}^{tree}`).trim() ? sourceBase : null;
  } catch {
    return null;
  }
}

export function observeCleanBaseCi(config: FactoryConfig, path: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, base: string) {
  if (!canCarryCi(config)) return null;
  const previous = readManagement(config, path, database => database.prepare(`
    SELECT previous_head FROM workflow_candidate WHERE run = ? AND repository = ? AND pr = ? AND head = ?
  `).get(assignment.run, candidate.repository, candidate.pr, candidate.head));
  const source = commitShaSchema.safeParse(previous?.previous_head);
  if (!source.success) return null;
  const sourceBase = proveCleanBaseMerge(config.root, source.data, candidate.head, base, config.delivery.queue.gitTimeoutMs);
  if (!sourceBase) return null;
  const snapshot = observeExactHeadCi(config, source.data);
  if (snapshot.status !== 'success' || snapshot.tested_sha !== source.data || !snapshot.run) return null;
  const carryover = { sourceHead: source.data, sourceBase, sourceRun: snapshot.run.html_url };
  return { snapshot, carryover };
}

export function observeExactHeadCi(config: FactoryConfig, head: string) {
  return ciSnapshot(config, { project: config.id, sha: head, pr: '', mode: 'head', run: '' });
}
