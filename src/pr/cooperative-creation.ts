import { commandReceipt, finishCommand, requireSameGithubWriter } from '../cli/command-receipt.js';
import type { Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { BodyState } from '../publication/github-body.js';
import { saveIssueFacts } from '../publication/installation-issue-state.js';
import { taskCheckout } from '../task/checkout.js';

export function recordCooperativeCreation(config: FactoryConfig, state: BodyState, actor: Actor, issue: number, head: string, title: string) {
  if (!config.policy.labelPrefix) return undefined;
  const assignment = state.assignment!;
  const context = taskCheckout({ repository: config.githubReadiness!.repository, issue, assignmentId: assignment.id, ...actor }, config.root);
  const { record } = context;
  if (record?.branch !== `refs/heads/${head}` || record.plan || !context.trees().some(tree => tree.path === record.path && tree.branch === record.branch)) {
    throw new VerbRefusal('Scoped PR creation requires the branch bound to the active worker checkout');
  }
  const now = new Date().toISOString();
  const command = commandReceipt(actor, {
    verb: 'pr-create', issue, pr: null, head: null, alias: assignment.owner, recovery: 'Repeat pr-create with the same branch and title',
  }, { issue, head, title, assignment: assignment.id }, now);
  const previous = state.requests.find(request => request.command?.verb === 'pr-create' && request.command.assignmentId === assignment.id);
  if (previous && previous.id !== command.id) throw new VerbRefusal('Repeat the original scoped PR creation request');
  requireSameGithubWriter(previous);
  if (previous) return previous;
  command.command!.assignmentId = assignment.id;
  state.requests.push(command);
  saveCreationState(config, state, now);
  return command;
}

export function finishCooperativeCreation(config: FactoryConfig, state: BodyState, receipt: ReturnType<typeof recordCooperativeCreation>, pr: number) {
  if (!receipt) return;
  if (receipt.command!.pr && receipt.command!.pr !== pr) throw new VerbRefusal('Scoped PR differs from the locally recorded PR');
  if (receipt.command!.finishedAt) return;
  const now = new Date().toISOString();
  receipt.command!.pr = pr;
  finishCommand(receipt, now, 0);
  saveCreationState(config, state, now);
}

function saveCreationState(config: FactoryConfig, state: BodyState, now: string) {
  const version = state.version++;
  state.updatedAt = now;
  saveIssueFacts(state, version, config);
}
