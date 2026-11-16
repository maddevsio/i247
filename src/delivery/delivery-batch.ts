import { VerbRefusal } from '../cli/verb-refusal.js';

export class BatchChanged extends VerbRefusal {}

/** Ordered members and prefix objects bind each merge to the composition tested by CI. */
export type BatchMember = { issue: number; pr: number; head: string };
export type BatchPrefix = BatchMember & { base: string; merge: string; tree: string };
export type BatchCandidate = { base: string; merge: string; members: BatchPrefix[] };
type BatchCheck = { status: 'success'; run: string } | { status: 'failure'; step: string };

/** Effects stay with the existing queue/CI/delivery owners; unknown outcomes must throw. */
export interface BatchForge {
  compose(members: BatchMember[]): BatchCandidate;
  check(candidate: BatchCandidate): Promise<BatchCheck>;
  deliver(candidate: BatchCandidate, position: number, run: string): void;
  reject(member: BatchMember, reason: string): void;
}

/** Recompose each half against its then-current base, after the preceding half delivers. */
export async function deliverBatch(members: BatchMember[], forge: BatchForge): Promise<void> {
  if (!members.length) return;
  const candidate = forge.compose(members);
  if (!candidate.members.length) return;
  const check = await forge.check(candidate);
  if (check.status === 'success') {
    for (let position = 0; position < candidate.members.length; position++) {
      try { forge.deliver(candidate, position, check.run); }
      catch (error) {
        if (!(error instanceof BatchChanged)) throw error;
        await deliverBatch(candidate.members.slice(position), forge);
        return;
      }
    }
    return;
  }
  if (candidate.members.length === 1) {
    forge.reject(candidate.members[0], check.step);
    return;
  }
  const middle = Math.ceil(candidate.members.length / 2);
  await deliverBatch(candidate.members.slice(0, middle), forge);
  await deliverBatch(candidate.members.slice(middle), forge);
}
