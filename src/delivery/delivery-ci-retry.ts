import { GithubTransient } from '../github/github-process.js';

/** Bounded in-process recovery for observation-only CI reads; writes retain their own receipts. */
const RETRY_DELAYS_MS = [10000, 20000];

export type CiRetry = (reason: string) => void;

function wait(delay: number) {
  return new Promise<void>(resolve => setTimeout(resolve, delay));
}

/**
 * The first observation owns the CI discovery deadline. Retries only re-read the exact candidate/run,
 * so a timeout is never turned into another full wait or a second dispatch.
 */
export async function observeWithRetry<T>(
  observe: () => T | Promise<T>,
  reread: (last: T | undefined) => T,
  unavailable: (value: T) => boolean,
  reason: (value: T) => string,
  onRetry: CiRetry,
) {
  let last: T | undefined;
  let lastReason = '';
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      onRetry(lastReason);
      await wait(RETRY_DELAYS_MS[attempt - 1]);
    }
    try {
      last = attempt === 0 ? await observe() : reread(last);
      if (!unavailable(last)) return last;
      lastReason = reason(last);
    } catch (error) {
      if (!(error instanceof GithubTransient) || attempt === RETRY_DELAYS_MS.length) throw error;
      lastReason = error.message.replace(/[\r\n]+/g, ' ');
    }
  }
  return last!;
}
