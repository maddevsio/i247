import { createHash } from 'node:crypto';
import { type BodyState } from './github-body.js';
import { requirementsText as issueRequirements } from '../cli/markdown-source.js';

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const snapshotHash = (snapshot: string) => createHash('sha256').update(snapshot).digest('hex');

export const requirements = (body: string, sections?: string[]) => { const snapshot = issueRequirements(body, sections); return { algorithm: 'sha256' as const, hash: snapshotHash(snapshot), snapshot }; };

export function refreshRequirements(state: BodyState, body: string, sections?: string[]) {
  const next = requirements(body, sections);
  if (state.requirements.hash !== next.hash) state.requirementsHistory.push({ requirements: state.requirements, reference: state.issue, at: state.updatedAt });
  state.requirements = { ...state.requirements, ...next };
}

/** A validated old snapshot proves equivalence; never carry evidence across a text edit. */
export function upgradeRequirements(state: BodyState, body: string, sections?: string[]) {
  const previous = state.requirements;
  const next = requirements(body, sections);
  if (previous.hash === next.hash || issueRequirements(previous.snapshot, sections) !== next.snapshot) return;
  state.requirements = { ...previous, ...next };
  if (state.progress?.requirementsHash === previous.hash) state.progress.requirementsHash = next.hash;
  for (const decision of state.decisions) {
    if (decision.requirementsHash === previous.hash) decision.requirementsHash = next.hash;
  }
}
