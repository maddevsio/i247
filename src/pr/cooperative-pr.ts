import type { FactoryConfig } from '../config/config.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { closingIssueReferences } from '../model/closing-issue-references.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { readIssueFacts } from '../publication/installation-issue-state.js';
import { requireActiveRoute, requireIssueOwnership } from '../task/cooperative-ownership.js';
import { observePull } from './observation.js';

export function requireCooperativePr(config: FactoryConfig, pr: number, expectedIssue?: number) {
  if (!config.policy.labelPrefix) return;
  const settings = config.githubReadiness!;
  const repository = repositoryAlias(settings.repository).toLowerCase();
  const issue = owningIssue(observePull(settings, pr).body, repository, pr, expectedIssue);
  const labels = requireIssueOwnership(config.policy, settings.repository, issue);
  const facts = readIssueFacts({ html_url: `https://github.com/${repository}/issues/${issue}`, body: null }, undefined, config);
  if (expectedIssue !== undefined && facts?.delivery?.pr === pr) return;
  requireActiveRoute(config.policy, labels, issue);
  if (!facts?.assignment?.active) throw new VerbRefusal(`PR #${pr} requires active local assignment evidence`);
  const assignment = facts.assignment;
  const retained = facts.requests.some(request => (request.command?.verb === 'pr-create' && request.command.pr === pr && request.command.assignmentId === assignment.id && request.command.exit === 0)
    || (request.publication?.pr === pr && request.publication.workCycle === assignment.workCycle));
  if (!retained) {
    throw new VerbRefusal(`PR #${pr} requires local PR creation or publication evidence for this work cycle`);
  }
}

function owningIssue(body: string | null, repository: string, pr: number, expectedIssue?: number) {
  const references = closingIssueReferences(body ?? '', repository);
  const issue = Number(references[0]?.number);
  if (!references.length || references.some(ref => repositoryAlias(ref.repository) !== repository || Number(ref.number) !== issue)
    || (expectedIssue !== undefined && issue !== expectedIssue)) {
    throw new VerbRefusal(`PR #${pr} must identify exactly one owning issue in the configured repository`);
  }
  return issue;
}
