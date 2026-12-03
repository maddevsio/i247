import { millisecondsPerSecond } from '../model/time-units.ts';
import { progressWait } from '../platform/progress-wait.ts';
import * as paths from 'node:path';
import * as files from 'node:fs';
import { waitForLock } from '../platform/node-lock.ts';
import * as limitsState from './github-limits-state.ts';
import { mutationSpacingMs, requestAdmission } from './github-limits-policy.ts';
import * as responses from './github-limit-response.ts';
import { GithubRateLimit } from './github-limit-error.ts';
import type { GithubRequest } from './github-request.ts';

const backoffGrowthFactor = 2;
const maximumBackoffMs = 900_000;

/** Cooperating CLI processes share admission and mutation exclusion on this host. */
export function withGithubRequest<T>(request: GithubRequest, timeout: number, action: () => T): T {
  const directory = limitsState.githubLimitsDirectory();
  files.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const mutationLock = request.mutation ? waitForLock(paths.join(directory, 'mutation.lock')) : null;
  try {
    const deadline = limitsState.changeGithubLimits(state => Math.max(state.retryAfter, request.mutation ? state.nextMutationAt : 0));
    const delay = deadline - Date.now();
    if (delay > 0) progressWait(delay, `GitHub cooldown/retry-after ${delay / millisecondsPerSecond}s`);
    const started = Math.max(Date.now(), deadline);
    const slot = limitsState.changeGithubLimits(state => requestAdmission(state, request, started, timeout));
    try {
      const value = action();
      completeResponse(value, request, false, started);
      return value;
    } catch (error) {
      if (!(error instanceof GithubRateLimit)) completeResponse(error, request, true, started);
      throw error;
    } finally {
      limitsState.changeGithubLimits(state => {
        state.slots = state.slots.filter(item => item.id !== slot.id);
        if (request.mutation) state.nextMutationAt = Math.max(Date.now(), started) + mutationSpacingMs;
      });
    }
  } finally { mutationLock?.release(); }
}
function completeResponse(value: unknown, request: GithubRequest, failed: boolean, started: number) {
  const observation = responses.githubRefusal(value, request, failed);
  const delay = limitsState.changeGithubLimits(state => {
    const now = Math.max(Date.now(), started);
    if (observation.rate || observation.transient && /retry-after:/i.test(observation.header)) {
      const delay = responses.refusalDelay(observation.header, state.backoff, now);
      state.retryAfter = Math.max(state.retryAfter, now + delay);
      state.backoff = Math.min(state.backoff * backoffGrowthFactor, maximumBackoffMs);
      return delay;
    }
    if (observation.success && started >= state.retryAfter) state.backoff = 60000;
    return 0;
  });
  if (observation.rate && observation.graphql) throw new GithubRateLimit(`GitHub GraphQL rate limit; retry the same command after ${delay / millisecondsPerSecond}s`);
}
