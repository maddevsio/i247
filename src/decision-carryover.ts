import { execFileSync } from 'node:child_process';

type Git = (args: string[], input?: string) => string;
type Candidate = { approved: string; head: string; base: string; root?: string; enabled?: boolean };
type Result = { carry: boolean; reason: string; recheck?: string; from?: string };
const sha = /^[0-9a-f]{40}$/;

/** Compare only proven base merges; unavailable Git evidence never grants carry-over. */
export function decisionCarryover(candidate: Candidate, git: Git = (args, input) => execFileSync('git', args, { cwd: candidate.root, encoding: 'utf8', input, timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'] })): Result {
  const { approved, head, base, enabled = true } = candidate;
  if (![approved, head, base].every(value => sha.test(value))) return { carry: false, reason: 'invalid revision' };
  if (!enabled) return { carry: false, reason: 'disabled' };
  if (approved === head) return { carry: true, reason: 'current revision', from: approved };
  if (!candidate.root) return { carry: false, reason: 'git evidence unavailable' };
  try {
    // First-parent traversal must reach the approved revision through merges only.
    let cursor = head;
    const resolutions: string[] = [];
    while (cursor !== approved) {
      const parents = git(['show', '-s', '--format=%P', cursor]).trim().split(/\s+/);
      if (parents.length !== 2 || !parents.every(value => sha.test(value))) return { carry: false, reason: 'task commits changed' };
      if (git(['merge-base', parents[1]!, base]).trim() !== parents[1]) return { carry: false, reason: 'non-base merge' };
      if (git(['show', '--remerge-diff', '--format=', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none', cursor]) !== '') resolutions.push(cursor);
      cursor = parents[0]!;
    }
    const oldBase = git(['merge-base', approved, base]).trim();
    const newBase = git(['merge-base', head, base]).trim();
    if (![oldBase, newBase].every(value => sha.test(value))) return { carry: false, reason: 'invalid merge base' };
    const patch = (start: string, end: string) => git(['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none', start, end]);
    const before = patch(oldBase, approved);
    const after = patch(newBase, head);
    if (before && before === after && resolutions.length === 0) return { carry: true, reason: 'unchanged task patch', from: approved };
    const rechecks = resolutions.reverse().map(revision => `git show --remerge-diff ${revision}`);
    return { carry: false, reason: 'resolution changed task patch', recheck: [`git range-diff ${oldBase}..${approved} ${newBase}..${head}`, ...rechecks].join('; ') };
  } catch {
    return { carry: false, reason: 'git evidence unavailable' };
  }
}
