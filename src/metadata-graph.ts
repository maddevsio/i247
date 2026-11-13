import type { NativeOperation } from './native-plan.js';
import type { NativeIssue, NativeReference } from './native-schema.js';
import { readNativeIssue } from './native-read.js';
import { VerbRefusal } from './verb-refusal.js';

/** Follow existing ancestry/prerequisites too; a new edge must not close an unseen cycle. */
export function migrationGraph(initial: NativeIssue[], operations: NativeOperation[]) {
  const issues = new Map(initial.map(issue => [issue.id, issue]));
  expandGraph(issues);
  for (const operation of operations) {
    if (!issues.has(operation.issue)) {
      const reference = [...issues.values()].flatMap(issue => issue.blocking.nodes).find(ref => ref.id === operation.issue);
      if (!reference) throw new VerbRefusal('Migration operation refers to an unknown issue');
      const issue = resolveNativeReference(reference);
      issues.set(issue.id, issue);
    }
  }
  expandGraph(issues);
  for (const operation of operations) {
    if (operation.to && ['parent', 'dependency'].includes(operation.kind) && !issues.has(operation.to)) throw new VerbRefusal('Migration operation target is unknown');
  }
  for (const kind of ['parent', 'dependency'] as const) {
    const edges = new Map([...issues.values()].map(issue => [issue.id, kind === 'parent' ? issue.parent ? [issue.parent.id] : [] : issue.blockedBy.nodes.map(value => value.id)]));
    for (const operation of operations.filter(op => op.kind === kind)) {
      const retained = edges.get(operation.issue)!.filter(id => id !== operation.from);
      edges.set(operation.issue, operation.to === null ? retained : [...retained, operation.to]);
    }
    rejectCycles(edges);
  }
  return [...issues.values()];
}

export function resolveNativeReference(reference: NativeReference) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([1-9][0-9]*)$/.exec(reference.url);
  if (!match) throw new VerbRefusal('Migration native relation URL invalid');
  const issue = readNativeIssue(match[1], Number(match[2]));
  if (issue.id !== reference.id) throw new VerbRefusal('Migration native relation identity mismatch');
  return issue;
}

function rejectCycles(edges: Map<string, string[]>) {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) throw new VerbRefusal('Migration contains a native hierarchy/dependency cycle');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of edges.get(id)!) visit(next);
    visiting.delete(id); visited.add(id);
  };
  for (const id of edges.keys()) visit(id);
}

function expandGraph(issues: Map<string, NativeIssue>) {
  for (const issue of issues.values()) {
    const references = [...issue.blockedBy.nodes, ...(issue.parent ? [issue.parent] : [])];
    for (const reference of references) if (!issues.has(reference.id)) issues.set(reference.id, resolveNativeReference(reference));
  }
}
