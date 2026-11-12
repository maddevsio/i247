import { createHash } from 'node:crypto';
import { type BodyState } from './github-body.js';
import { issueRequirements } from './task-observation.js';

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const requirements = (body: string) => { const snapshot = issueRequirements(body); return { algorithm: 'sha256' as const, hash: createHash('sha256').update(snapshot).digest('hex'), snapshot }; };

export function refreshRequirements(state: BodyState, body: string) {
  const next = requirements(body);
  if (state.requirements.hash !== next.hash) state.requirementsHistory.push({ requirements: state.requirements, reference: state.issue, at: state.updatedAt });
  state.requirements = { ...state.requirements, ...next };
}
