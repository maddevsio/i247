import { appLogin } from '../github/accounting.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { closingIssueReferences } from '../model/closing-issue-references.js';
import type { ReadinessConfig } from './observation.js';

export function requireAppLinkedIssue(config: Pick<ReadinessConfig, 'repository' | 'issue' | 'policy'>, body: string | null) {
  if (!appLogin() && !config.policy?.labelPrefix) return;
  const references = closingIssueReferences(body ?? '', config.repository);
  const issue = String(config.issue);
  const repository = config.repository.toLowerCase();
  if (!references.length || references.some(ref => ref.repository !== repository || ref.number !== issue)) {
    throw new VerbRefusal(`Managed PR must identify exactly one owning issue with Closes #${issue}`);
  }
}
