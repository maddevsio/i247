import { ciSnapshot } from './ci.js';

/** Read-only bounded polling; no dispatches or retries of external writes. */
export async function waitForCi(
  config: Parameters<typeof ciSnapshot>[0], request: Parameters<typeof ciSnapshot>[1],
  progress: (message: string) => void,
) {
  const deadline = Date.now() + 30 * 60 * 1000;
  let interval = 15000;
  let selected = { ...request };
  for (;;) {
    const snapshot = ciSnapshot(config, selected);
    if (snapshot.reason === 'timeout_budget_exceeded') return snapshot;
    if (snapshot.status !== 'pending' && snapshot.status !== 'no-run') return snapshot;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ...snapshot, status: 'unavailable' as const, reason: 'wait_timeout' };
    if (snapshot.run) {
      selected = { ...selected, run: String(snapshot.run.id) };
      if (snapshot.run.status === 'queued') {
        const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(snapshot.run.created_at)) / 1000));
        progress(`CI queued ${seconds}s · ${snapshot.run.html_url}\n`);
      }
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(interval, remaining)));
    interval = Math.min(interval * 2, 60000);
  }
}
