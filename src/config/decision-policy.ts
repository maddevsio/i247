import type { FactoryConfig } from './config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
type Contract = NonNullable<FactoryConfig['projects'][string]['githubReadiness']>;

/** Normalize legacy role selectors without changing their configured scope. */
export function decisionsFor(config: Pick<Contract, 'decisions' | 'decisionRoles'>) {
  if (config.decisions) return config.decisions;
  return Object.fromEntries(Object.entries(config.decisionRoles ?? {}).map(([purpose, roles]) => [purpose, {
    roles, criterion: '', marker: purpose === 'review' ? 'Review' : 'Acceptance',
    verdicts: purpose === 'review' ? { positive: 'approve', negative: 'changes' } : { positive: 'accept', negative: 'reject' },
    carryOverOnBaseMerge: true, humanHandoff: false, required: 'any' as const, kind: 'agent' as const, guidance: purpose === 'review' ? 'code-review' as const : 'product' as const,
  }]));
}

/** Product evidence stays in the same published notes; empty headings prove nothing. */
export function validateDecisionNotes(policy: ReturnType<typeof decisionsFor>[string], verdict: string, notes: string) {
  if (policy.kind === 'human') throw new VerbRefusal('Human decisions are reserved; agent publication unavailable');
  if (![policy.verdicts.positive, policy.verdicts.negative].includes(verdict)) throw new VerbRefusal('Invalid configured decision verdict');
  if (policy.guidance !== 'product') return;
  const sections = policy.humanHandoff ? ['Checked', 'For a human'] : ['Checked'];
  for (const section of sections) {
    const heading = new RegExp('^(#{1,6}) +'+section+' *\\r?\\n', 'm').exec(notes);
    const content = heading && notes.slice(heading.index + heading[0].length).split(new RegExp('^#{1,'+heading[1].length+'} +', 'm'))[0];
    if (!content?.trim()) throw new VerbRefusal(`Product NOTES require a nonempty ${section} section`);
  }
}

/** Explicit purpose roles authorize decisions; legacy configs retain their capability guards. */
export function decisionPermission(config: Contract, purpose: string) {
  return config.decisions ? 'github.decision' : purpose === 'acceptance' ? 'acceptance.record' : 'review.record';
}

