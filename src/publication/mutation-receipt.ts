import { alias as roleAlias } from '../bootstrap/message-alias.js';
import type { FactoryConfig } from '../config/config.js';
import { sha } from '../task/github-update-input.js';
import * as receipts from '../cli/command-receipt.js';
import { z } from 'zod';
import type { Actor } from '../config/authorization.js';
import type { BodyState } from './github-body.js';
import type { Update, Decision } from '../task/github-update-input.js';
import { github, type ReadinessConfig } from '../pr/pr-observation.js';

const decisionHeadSchema = z.object({ head: z.object({ sha }) });

export function mutationPublication(input: Update | Decision, state: BodyState, settings: ReadinessConfig): BodyState['requests'][number]['publication'] {
  let publication: BodyState['requests'][number]['publication'] = null;
  if (input.action === 'record' || input.action === 'progress') publication = { pr: input.pr, sha: input.action === 'record' ? input.sha : input.progress.sha, workCycle: input.workCycle, status: 'pending', error: null };
  if (input.action === 'link-comment') {
    const decision = state.decisions.find(d => d.id === input.decisionId)!;
    publication = { pr: decision.pr, sha: decision.sha, workCycle: decision.workCycle, status: 'pending', error: null };
  }
  if (input.action === 'revoke' || input.action === 'rework') {
    const pr = input.action === 'revoke' ? state.decisions.find(d => d.id === input.decisionId)!.pr : input.pr;
    const head = decisionHeadSchema.parse(github(`repos/${settings.repository}/pulls/${pr}`));
    publication = { pr, sha: head.head.sha, workCycle: state.assignment!.workCycle, status: 'pending', error: null };
  }  return publication;
}

export function mutationReceipt(config: FactoryConfig, input: Update | Decision, actor: Actor, state: BodyState, hash: string, publication: BodyState['requests'][number]['publication'], now: string): BodyState['requests'][number] {
  const verb = input.action === 'record' ? decisionVerb(input.purpose) : ({ progress: 'task-impl', start: 'task-start', triage: 'task-triage', assign: 'task-assign', 'assign-decision': 'task-assign', release: 'task-release' } as Record<string, string>)[input.action] ?? 'task-update';
  const owner = [state.assignment, ...state.decisionAssignments].find(assigned => assigned?.role === actor.role && assigned.sessionId === actor.sessionId);
  const command = receipts.commandReceipt(actor, { verb, issue: input.issue, pr: publication?.pr ?? null, head: publication?.sha ?? null,
    alias: owner ? owner.owner : roleAlias(config, actor.role),
    recovery: `Repeat the original ${verb} command with requestId=${input.requestId}` }, input, now).command;
  let purpose = 'purpose' in input ? input.purpose : undefined;
  if ('decisionId' in input) purpose = state.decisions.find(decision => decision.id === input.decisionId)?.purpose;
  const mutation = { action: input.action, ...(purpose ? { purpose } : {}),
    ...(input.action === 'assign' ? { targetId: input.targetId } : {}), ...(input.action === 'release' ? { assignmentId: input.assignmentId } : {}) };
  return { id: input.requestId, digest: hash, publication, command, mutation, tool: ['record', 'revoke', 'link-comment'].includes(input.action) ? 'github.decision' : 'github.update' };
}


function decisionVerb(purpose: string): string {
  return purpose === 'review' ? 'review' : 'decide';
}
