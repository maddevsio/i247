import { createHash } from 'node:crypto';
import type { BodyState } from '../publication/github-body.js';

/** Unassigned task metadata supports durable creation and state-only edit receipts. */
export function newTaskState(issue: string, body: string, now: string): BodyState {
  return { schemaVersion: 1, version: 1, issue, updatedAt: now,
    requirements: { algorithm: 'sha256', hash: createHash('sha256').update(body.trim()).digest('hex'), snapshot: body.trim() },
    assignment: null, binding: null, progress: null, decisionAssignments: [], decisions: [], requirementsHistory: [],
    legacy: { disposition: 'historical-provenance-only', references: [] }, requests: [] };
}
