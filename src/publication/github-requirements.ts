import { createHash } from 'node:crypto';
import { type BodyState } from './github-body.js';
import { requirementsText as issueRequirements } from '../cli/markdown-source.js';
import { InvalidIssueRequirements } from '../task/template-requirements.js';

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const snapshotHash = (snapshot: string) => createHash('sha256').update(snapshot).digest('hex');

export const requirements = (body: string, sections?: string[]) => { const snapshot = issueRequirements(body, sections); return { algorithm: 'sha256' as const, hash: snapshotHash(snapshot), snapshot }; };

export function refreshRequirements(state: BodyState, body: string, sections?: string[]) {
  const previous = state.requirements;
  state.requirements = { ...previous, ...requirements(body, sections) };
  if (previous.hash === state.requirements.hash) return;
  state.requirementsHistory.push({ requirements: previous, reference: state.issue, at: state.updatedAt });
  delete state.requirements.editId;
}

/** A validated old snapshot proves equivalence; never carry evidence across a text edit. */
export function upgradeRequirements(state: BodyState, body: string, sections?: string[]) {
  const previous = state.requirements;
  const next = requirements(body, sections);
  if (previous.hash === next.hash || previous.snapshot === undefined || issueRequirements(previous.snapshot, sections) !== next.snapshot) return;
  state.requirements = { ...previous, ...next };
  if (state.progress?.requirementsHash === previous.hash) state.progress.requirementsHash = next.hash;
  for (const decision of state.decisions) {
    if (decision.requirementsHash === previous.hash) decision.requirementsHash = next.hash;
  }
}
/** Read projections can retain accepted facts when the live description is incomplete. */
export function observedRequirements(body: string, sections?: string[]) {
  try { return requirements(body, sections); }
  catch (error) {
    if (error instanceof InvalidIssueRequirements) return null;
    throw error;
  }
}
