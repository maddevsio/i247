import { execFileSync } from 'node:child_process';
import { commitShaSchema } from '../model/commit-sha.js';
import { configuredDecision, decisionsFor } from '../publication/decisions.js';
import { liveBaseComparison, observePr, type PrObservation, type ReadinessConfig } from '../pr/pr-observation.js';
import { ciSnapshot } from './ci.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type CiSnapshot = ReturnType<typeof ciSnapshot>;

const proofGit = (root: string) => (...args: string[]) => execFileSync('git', ['--no-replace-objects', ...args], {
  cwd: root, timeout: 30000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
});

/** Only one merge of the observed base is eligible. Compare raw paths, modes and blob IDs. */
export function proveCleanBaseMerge(root: string, head: string, base: string) {
  const git = proofGit(root);
  try {
    const [source, parent, extra] = git('show', '-s', '--format=%P', head).trim().split(' ');
    if (extra !== undefined || parent !== base) return null;
    const sourceHead = commitShaSchema.parse(source);
    const sourceBase = commitShaSchema.parse(git('merge-base', '--all', sourceHead, base).trim());
    if (sourceBase === sourceHead || sourceBase === base) return null;
    const paths = (to: string) => git('diff', '--name-only', '--no-renames', '-z', sourceBase, to, '--').split('\0').filter(Boolean);
    const taskPaths = new Set(paths(sourceHead));
    if (!taskPaths.size || paths(base).some(path => taskPaths.has(path))) return null;
    const patch = (from: string, to: string) => git('diff-tree', '-r', '--raw', '--no-abbrev', '--no-commit-id', '--no-renames', '-z', from, to);
    if (patch(sourceBase, sourceHead) !== patch(base, head)) return null;
    const merged = git('merge-tree', '--write-tree', '--no-messages', sourceHead, base).trim();
    return merged === git('rev-parse', `${head}^{tree}`).trim() ? { sourceHead, sourceBase, base } : null;
  } catch {
    return null;
  }
}

/** The opt-in carries workflow evidence only. Decisions still apply to the new head. */
export function cleanBaseCi(settings: ReadinessConfig, facts: PrObservation, current: CiSnapshot | null) {
  if (!settings.delivery.carryCiAcrossCleanBaseMerge || !settings.root || current?.status !== 'no-run'
    || settings.delivery.freshness !== 'head-contains-base' || !currentDecisions(settings, facts)) return null;
  const head = facts.pull.head.sha;
  const base = facts.pull.merged ? mergedBase(settings.root, facts.pull) : openBase(settings, facts.pull);
  if (!base) return null;
  const proof = proveCleanBaseMerge(settings.root, head, base);
  if (!proof) return null;
  const source = ciSnapshot(settings, { sha: proof.sourceHead, mode: 'head' });
  if (source.status !== 'success' || source.tested_sha !== proof.sourceHead || !source.run) return null;
  return { ...source, candidate_sha: head, base_sha: base, cleanBase: proof, reason: 'clean_base_merge_ci' };
}

function openBase(settings: ReadinessConfig, pull: PrObservation['pull']) {
  const base = liveBaseComparison(settings, pull.head.sha);
  return !base.behind && pull.base?.ref === base.ref ? base.sha : null;
}

/** For a completed merge the immutable first parent is the pre-merge base. */
function mergedBase(root: string, pull: PrObservation['pull']) {
  if (!pull.merge_commit_sha) return null;
  const git = proofGit(root);
  try {
    const [base, head, extra] = git('show', '-s', '--format=%P', pull.merge_commit_sha).trim().split(' ');
    if (head !== pull.head.sha || extra !== undefined) return null;
    const actualTree = commitShaSchema.parse(git('rev-parse', `${pull.merge_commit_sha}^{tree}`).trim());
    return actualTree === git('rev-parse', `${head}^{tree}`).trim() ? commitShaSchema.parse(base) : null;
  } catch {
    return null;
  }
}

export function requireCarriedCi(settings: ReadinessConfig, pr: number, head: string, carry: NonNullable<CiSnapshot['cleanBase']>) {
  const facts = observePr(settings, pr);
  if (facts.pull.head.sha !== head || facts.pull.state !== 'open' || facts.pull.draft || !currentDecisions(settings, facts)) {
    throw new VerbRefusal('Candidate or decisions changed after CI carry-over proof; inspect task-status before retrying deliver');
  }
  const base = liveBaseComparison(settings, head);
  if (base.sha !== carry.base || base.ref !== facts.pull.base?.ref || base.behind) {
    throw new VerbRefusal('Base moved after CI carry-over proof; observe current CI before retrying deliver');
  }
}

function currentDecisions(settings: ReadinessConfig, facts: PrObservation) {
  const policies = Object.entries(decisionsFor(settings));
  return settings.outcomes.every(row => {
    const purpose = policies.find(([, policy]) => policy.criterion === row.id)?.[0];
    if (!purpose && (!row.requiredForDelivery || (row.source !== 'review' && row.source !== 'decision'))) return true;
    return configuredDecision(settings, facts.metadata, purpose ?? (row.source === 'review' ? 'review' : 'acceptance'), row.id, facts.pull.head.sha)?.verdict === 'passed';
  });
}
