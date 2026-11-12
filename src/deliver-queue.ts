import { rankedPriorities, taskPriority, observeDeliveryBlocker } from './task-priority.js';
import { queueCi } from './queue-ci.js';
import { prepareQueueMerge } from './queue-merge.js';
import { z } from 'zod';
import { authorize, type Actor } from './authorization.js';
import type { FactoryConfig } from './config.js';
import { configuredDecision, decisionsFor } from './decisions.js';
import { pendingPublications, publicationOwner, readBodyState } from './github-body.js';
import { github, githubPages, observePr, readinessForIssue, type ReadinessConfig } from './pr-observation.js';
import { prStatus } from './pr-status.js';
import { ciNext, ciSnapshot } from './ci.js';
import { runTaskVerb } from './task-verbs.js';
import { GithubRateLimit } from './github-process.js';
import { VerbRefusal } from './verb-refusal.js';

const positive = z.number().int().positive().safe();
const issueSchema = z.object({ number: positive, body: z.string(), html_url: z.url(), state: z.string().default('open'), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional() });
type Entry = { issue: number; pr: number | null; status: 'delivered' | 'skipped'; next: string };

function approval(config: ReadinessConfig, state: NonNullable<ReturnType<typeof readBodyState>>) {
  const policies = decisionsFor(config);
  const rows = config.outcomes.filter(row => row.requiredForDelivery && ['review', 'decision'].includes(row.source));
  // Admission remembers completed approvals from earlier heads. Live readiness,
  // including proven base-merge carry-over, still decides whether delivery is safe.
  const approvals = [...new Set(state.decisions.map(decision => decision.sha))].map(revision => {
    const decisions = rows.map(row => {
      const purpose = Object.keys(policies).find(key => policies[key].criterion === row.id) ?? (row.source === 'review' ? 'review' : 'acceptance');
      return configuredDecision(config, state, purpose, row.id, revision);
    });
    return decisions.length && decisions.every(decision => decision?.verdict === 'passed') ? decisions.map(decision => decision!.at).sort().at(-1)! : null;
  });
  return approvals.filter(at => at !== null).sort()[0] ?? null;
}

/** Explicit bounded coordinator batch. Existing publishers retain ownership and retry guards. */
export function deliverQueue(config: FactoryConfig, projectId: string, actor: Actor, max?: number) {
  authorize(config, actor, 'github.update');
  if (actor.role !== config.topology.coordinator) throw new VerbRefusal('deliver-queue requires the configured coordinator');
  const project = Object.hasOwn(config.projects, projectId) ? config.projects[projectId] : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('deliver-queue requires project GitHub readiness');
  const limit = max === undefined ? Infinity : positive.parse(max);
  const settings = { ...project.githubReadiness, root: project.root, policy: project.policy };
  const root = `repos/${settings.repository}`;
  const issues = githubPages(`${root}/issues?state=open`, issueSchema);
  const entries: Entry[] = [];
  const candidates: { issue: number; pr: number; priority: number; at: string }[] = [];
  for (const issue of issues.filter(issue => issue.pull_request === undefined)) {
    const state = readBodyState(issue.body, issue.html_url);
    if (!state?.assignment?.active) continue;
    const pending = pendingPublications(state);
    if (pending.length) {
      entries.push({ issue: issue.number, pr: pending[0].publication!.pr, status: 'skipped', next: pending.map(receipt => {
        const owner = publicationOwner(state, receipt.id);
        return `${owner.owner}: make ${receipt.tool === 'github.decision' ? 'task-decision' : 'task-update'} PROJECT=${projectId} ROLE=${owner.role} SESSION=${owner.sessionId} INPUT=retry.json; retry.json=${JSON.stringify({ projectId, issue: issue.number, requestId: receipt.id, action: 'retry' })}`;
      }).join('; ') });
      continue;
    }
    if (!state.progress) continue;
    const contract = readinessForIssue(settings, issue.number);
    const at = approval(contract, state);
    const pr = state.requests.findLast(receipt => receipt.publication?.sha === state.progress!.sha && receipt.publication.status === 'published')?.publication?.pr;
    if (!at || !pr) continue;
    const priorities = rankedPriorities(project.priorities);
    const rank = priorities.findIndex(value => value.name === taskPriority(project.priorities, issue.labels.map(label => label.name)));
    candidates.push({ issue: issue.number, pr, at, priority: rank < 0 ? priorities.length : rank });
  }
  candidates.sort((a, b) => a.priority - b.priority || a.at.localeCompare(b.at) || a.issue - b.issue);
  return (async () => {
  for (const item of candidates.slice(0, limit)) {
    const contract = readinessForIssue(settings, item.issue);
    try {
      const live = z.object({ labels: z.array(z.object({ name: z.string() })) }).parse(github(`${root}/issues/${item.issue}`));
      const blocker = observeDeliveryBlocker(project, live.labels.map(label => label.name));
      if (blocker) throw new VerbRefusal(blocker);
      let facts = observePr(contract, item.pr);
      const status = prStatus(contract, facts);
      if (!facts.pull.merged && (facts.pull.state !== 'open' || facts.pull.draft)) throw new VerbRefusal(`${status.owner}: reconcile closed or draft PR #${item.pr}`);
      const requireEvidence = () => {
      const current = prStatus(contract, facts);
      const blocked = current.rows.filter(row => row.requiredForDelivery && row.verdict !== 'passed' && !contract.outcomes.some(outcome => outcome.id === row.id && outcome.source === 'ci'));
      if (blocked.length) throw new VerbRefusal(blocked.map(row => {
        const owners = facts.metadata?.decisionAssignments.filter(assignment => assignment.active && assignment.scope.includes(row.id)) ?? [];
        return owners.length ? owners.map(owner => `${owner.owner}: re-check ${facts.pull.head.sha}; make decide PROJECT=${projectId} ROLE=${owner.role} SESSION=${owner.sessionId} ISSUE=${item.issue} PR=${item.pr} VERDICT=${Object.values(decisionsFor(contract)).find(policy => policy.roles.includes(owner.role))!.verdicts.positive} NOTES=decision.txt; ${row.next}`).join('; ') : `${row.owner}: ${row.id}: ${row.next}`;
      }).join('; '));
      };
      requireEvidence();
      if (!facts.pull.merged) {
        const repository = z.object({ default_branch: z.string().min(1) }).parse(github(root));
        const base = z.object({ commit: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) }).parse(github(`${root}/branches/${encodeURIComponent(repository.default_branch)}`));
        const comparison = z.object({ behind_by: z.number().int().nonnegative() }).parse(github(`${root}/compare/${base.commit.sha}...${facts.pull.head.sha}`));
        if (comparison.behind_by) {
          if (!facts.pull.head.ref) throw new VerbRefusal(`${status.owner}: PR branch unknown; reconcile before merge preparation`);
          try {
            prepareQueueMerge({ root: project.root, repository: settings.repository, pr: item.pr, head: facts.pull.head.sha,
              base: base.commit.sha, ref: facts.pull.head.ref, owner: status.owner }, project.deliveryQueue);
          } catch (error) {
            if (error instanceof VerbRefusal) throw error;
            throw new VerbRefusal(`${status.owner}: merge preparation or push rejected or uncertain for PR #${item.pr}; make -s task-status PROJECT=${projectId} ISSUE=${item.issue}; reconcile the live head and retained plan before retrying deliver-queue`);
          }
          facts = observePr(contract, item.pr);
          requireEvidence();
        }
      }
      const ci = facts.pull.merged ? ciSnapshot(config, { project: projectId, sha: facts.pull.head.sha, pr: String(item.pr) })
        : await queueCi(config, projectId, item.pr, facts.pull.head.sha, facts.pull.head.ref ?? '');
      if (ci.status !== 'success') {
        const next = ciNext(ci, facts.pull.head.ref ?? '', String(item.pr));
        throw new VerbRefusal(`${status.owner}: ${next.command ?? next.next}; make -s ci-status PROJECT=${projectId} SHA=${facts.pull.head.sha} PR=${item.pr} REF=${facts.pull.head.ref ?? ""} WAIT=1`);
      }
      runTaskVerb(config, actor, { command: 'deliver', projectId, issue: item.issue, pr: item.pr }, undefined, { ci: new Map([[facts.pull.head.sha, ci]]), briefs: new Map() });
      entries.push({ issue: item.issue, pr: item.pr, status: 'delivered', next: `Verified merge and issue closure at ${facts.pull.head.sha}` });
    } catch (error) {
      if (error instanceof GithubRateLimit) throw error;
      entries.push({ issue: item.issue, pr: item.pr, status: 'skipped', next: error instanceof VerbRefusal ? error.message : 'Observation or delivery outcome uncertain; inspect task-status and rerun deliver-queue explicitly' });
    }
  }
  return { kind: 'deliver-queue', project: projectId, entries, delivered: entries.filter(entry => entry.status === 'delivered').length,
    skipped: entries.filter(entry => entry.status === 'skipped').length, remaining: Math.max(0, candidates.length - limit) };
  })();
}

export function renderDeliveryQueue(result: Awaited<ReturnType<typeof deliverQueue>>) {
  return [...result.entries.map(entry => `#${entry.issue} PR ${entry.pr ?? 'unknown'} ${entry.status}: ${entry.next.replace(/[\r\n]+/g, ' ')}`),
    `deliver-queue: delivered ${result.delivered}; skipped ${result.skipped}; remaining ${result.remaining}`, ''].join('\n');
}
