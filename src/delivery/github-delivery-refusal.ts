import { fastForwardPrimary } from '../task/writer-release.js';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { githubPages, type ReadinessConfig } from '../pr/pr-observation.js';
import { commandAccounting } from '../github/github-accounting.js';
import { githubExec } from '../github/github-process.js';

const changedFilenameSchema = z.object({ filename: z.string(), previous_filename: z.string().default('') });

const workflowAction = 'token lacks workflow scope: run gh auth refresh -h github.com -s workflow';

/** OAuth scopes are read from the credentials actually used by gh, never local token configuration. */
export function requireWorkflowScope(settings: ReadinessConfig, pr: number, workflowSafe = false, observed?: { workflowChanged?: boolean; workflowScopes?: string }) {
  if (workflowSafe) return;
  if (observed?.workflowChanged !== true) {
    const files = githubPages(`repos/${settings.repository}/pulls/${pr}/files`, changedFilenameSchema);
    if (!files.some(file => [file.filename, file.previous_filename].some(path => path.startsWith('.github/workflows/')))) return;
  }
  let scopes = observed?.workflowScopes;
  if (scopes === undefined) {
    const response = githubExec('gh', ['api', `repos/${settings.repository}`, '--include'], { encoding: 'utf8', timeout: 30000 });
    // Tokens without OAuth headers still rely on GitHub's permission enforcement at merge time.
    scopes = /^x-oauth-scopes:[ \t]*(.*)\r?$/im.exec(response)?.[1];
  }
  if (scopes !== undefined) requireScopes(scopes);
}

function requireScopes(scopes: string) {
  if (!scopes.split(',').map(scope => scope.trim()).includes('workflow')) throw new VerbRefusal(`Delivery blocked: ${workflowAction}; no delivery writes performed`);
}

/** A failed write is uncertain: retain published evidence and require observation before retrying. */
export function mergeGithubDelivery(settings: ReadinessConfig, pr: number, head: string) {
  settings.beforeMerge?.();
  try {
    githubExec('gh', ['pr', 'merge', String(pr), '--repo', settings.repository, '--squash', '--match-head-commit', head], { encoding: 'utf8', timeout: 30000 });
  } catch (error) {
    const reason = mergeReason(error);
    const writes = commandAccounting()?.writeLog.map(entry => `${entry.operation} (${entry.outcome})`).join(', ') ?? 'unknown (accounting unavailable)';
    throw new VerbRefusal(`Merge refused: ${reason}; writes in this invocation: ${writes}; inspect task-status and PR merge state, then retry the same deliver command. If GitHub regenerated the merge commit, ci-status names the required ci-dispatch for the current merge; unchanged head decisions remain valid.`);
  }
  fastForwardPrimary(settings.testFixture);
}

function mergeReason(error: unknown) {
  if (error instanceof VerbRefusal) return error.message;
  const failure = error as { stderr?: unknown };
  const stderr = String(failure.stderr);
  if (/workflow.*scope/i.test(stderr)) return workflowAction;
  if (/mergeable|merge conflict/i.test(stderr)) return 'GitHub reports merge conflicts; resolve conflicts and refresh exact-head evidence';
  if (/protected|policy|required.*check/i.test(stderr)) return 'GitHub branch policy blocked the merge; satisfy the required checks and reviews';
  return 'GitHub merge failed or outcome is unknown; inspect GitHub permissions, branch policy and PR state';
}
