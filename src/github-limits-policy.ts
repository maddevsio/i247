import { randomUUID } from 'node:crypto';
import { GithubRateLimit } from './github-limit-error.ts';
import type { GithubRequest } from './github-request.ts';
import type { GithubLimits, RequestSlot } from './github-limits-state.ts';

export function requestAdmission(state: GithubLimits, request: GithubRequest, now: number, timeout: number): RequestSlot {
  state.slots = state.slots.filter(slot => liveSlot(slot, now));
  state.history = state.history.filter(row => now - row.at < (row.mutation ? 3600000 : 60000));
  if (!request.quotaFree && state.retryAfter > now) refuseUntil(state.retryAfter, now);
  if (state.slots.length >= 100) throw new GithubRateLimit('GitHub client concurrency limit; retry the same command');
  if (request.mutation) {
    const uncertain = state.slots.find(slot => slot.mutation);
    if (uncertain) refuseUntil(uncertain.until, now);
  }
  checkRequestBudget(state, request, now);
  const slot = { id: randomUUID(), pid: process.pid, until: now + timeout + 1000, mutation: request.mutation };
  state.slots.push(slot);
  state.history.push({ at: now, graphql: request.transport === 'GraphQL', mutation: request.mutation });
  if (request.mutation) state.nextMutationAt = now + 1000;
  return slot;
}
function liveSlot(slot: RequestSlot, now: number) {
  if (slot.until > now) return true;
  try { process.kill(slot.pid, 0); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false; throw error; }
}
function checkRequestBudget(state: GithubLimits, request: GithubRequest, now: number) {
  if (request.quotaFree) return;
  const graphql = request.transport === 'GraphQL';
  const recent = state.history.filter(row => row.graphql === graphql && now - row.at < 60000);
  const points = recent.reduce((sum, row) => sum + (row.mutation ? 5 : 1), 0) + (request.mutation ? 5 : 1);
  if (points > (graphql ? 2000 : 900)) refuseUntil(recent[0].at + 60000, now);
  const content = state.history.filter(row => row.mutation);
  if (request.mutation && content.length >= 500) refuseUntil(content[0].at + 3600000, now);
}
export function refuseUntil(deadline: number, now: number): never {
  throw new GithubRateLimit(`GitHub request cooldown; retry the same command after ${Math.max(1, Math.ceil((deadline - now) / 1000))}s`);
}
