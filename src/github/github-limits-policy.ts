import { secondaryMutationPoints } from './github-request.ts';
import { millisecondsPerSecond } from '../model/time-units.ts';
import { randomUUID } from 'node:crypto';
import { GithubRateLimit } from './github-limit-error.ts';
import type { GithubRequest } from './github-request.ts';
import type { GithubLimits, RequestSlot } from './github-limits-state.ts';

const pointWindowMs = 60_000;
const contentWindowMs = 3_600_000;
const slotGraceMs = 1_000;
export const mutationSpacingMs = 1_000;
const concurrentRequestsLimit = 100;
const restPointsPerWindow = 900;
const graphqlPointsPerWindow = 2_000;
const contentWritesPerWindow = 500;

export function requestAdmission(state: GithubLimits, request: GithubRequest, now: number, timeout: number): RequestSlot {
  state.slots = state.slots.filter(slot => liveSlot(slot, now));
  state.history = state.history.filter(row => now - row.at < (row.mutation ? contentWindowMs : pointWindowMs));
  if (state.retryAfter > now) refuseUntil(state.retryAfter, now);
  if (state.slots.length >= concurrentRequestsLimit) throw new GithubRateLimit('GitHub client concurrency limit; retry the same command');
  if (request.mutation) {
    const uncertain = state.slots.find(slot => slot.mutation);
    if (uncertain) refuseUntil(uncertain.until, now);
  }
  checkRequestBudget(state, request, now);
  const slot = { id: randomUUID(), pid: process.pid, until: now + timeout + slotGraceMs, mutation: request.mutation };
  state.slots.push(slot);
  state.history.push({ at: now, graphql: request.transport === 'GraphQL', mutation: request.mutation });
  if (request.mutation) state.nextMutationAt = now + mutationSpacingMs;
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
  const recent = state.history.filter(row => row.graphql === graphql && now - row.at < pointWindowMs);
  const points = recent.reduce((sum, row) => sum + (row.mutation ? secondaryMutationPoints : 1), 0) + (request.mutation ? secondaryMutationPoints : 1);
  if (points > (graphql ? graphqlPointsPerWindow : restPointsPerWindow)) refuseUntil(recent[0].at + pointWindowMs, now);
  const content = state.history.filter(row => row.mutation);
  if (request.mutation && content.length >= contentWritesPerWindow) refuseUntil(content[0].at + contentWindowMs, now);
}
export function refuseUntil(deadline: number, now: number): never {
  throw new GithubRateLimit(`GitHub request cooldown; retry the same command after ${Math.max(1, Math.ceil((deadline - now) / millisecondsPerSecond))}s`);
}
