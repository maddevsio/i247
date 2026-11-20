import { GithubTransient } from '../github/github-process.js';

/** Bounded in-process recovery for observation-only CI reads; writes retain their own receipts. */
const firstRetryDelayMs = 10_000;
const secondRetryDelayMs = 20_000;
const RETRY_DELAYS_MS = [firstRetryDelayMs, secondRetryDelayMs];

export type CiRetry = (reason: string) => void;

function wait(delay: number) {
  return new Promise<void>(resolve => setTimeout(resolve, delay));
}

/**
 * The first observation owns one overall CI discovery deadline. Retries only re-read the exact
 * candidate/run within the remaining budget; an expired budget is returned as an unresolved timeout.
 */
export async function observeWithRetry<T extends { status: string; reason: string }>(
  observe: () => T | Promise<T>,
  reread: (last: T | undefined) => T,
  unavailable: (value: T) => boolean,
  reason: (value: T) => string,
  onRetry: CiRetry,
  deadline: number,
) {
  let last: T | undefined;
  let lastError: unknown;
  let lastReason = '';
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      onRetry(lastReason);
      await wait(Math.min(RETRY_DELAYS_MS[attempt - 1], remaining));
      if (Date.now() >= deadline) break;
    }
    try {
      last = attempt === 0 ? await observe() : reread(last);
      if (Date.now() >= deadline) break;
      if (!unavailable(last)) return last;
      lastReason = reason(last);
    } catch (error) {
      if (!(error instanceof GithubTransient) || attempt === RETRY_DELAYS_MS.length) throw error;
      lastError = error;
      lastReason = error.message.replace(/[\r\n]+/g, ' ');
    }
  }
  if (last) return { ...last, status: 'unavailable', reason: 'wait_timeout' };
  throw lastError;
}
