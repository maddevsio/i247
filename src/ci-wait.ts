import { ciSnapshot } from './ci.js';

/** Read-only bounded polling; no dispatches or retries of external writes. */
export async function waitForCi(
  config: Parameters<typeof ciSnapshot>[0], request: Parameters<typeof ciSnapshot>[1],
  progress: (message: string) => void,
  options: { ignoreRun?: number; initial?: ReturnType<typeof ciSnapshot>; intervalMs?: number; timeoutMs?: number } = {},
) {
  const deadline = Date.now() + (options.timeoutMs ?? 30 * 60 * 1000);
  let interval = options.intervalMs ?? 15000;
  const observe = (snapshot: ReturnType<typeof ciSnapshot>) => snapshot.run?.id === options.ignoreRun && options.ignoreRun !== undefined
    ? { ...snapshot, status: 'no-run' as const, run: null, jobs: [] } : snapshot;
  let snapshot = observe(options.initial ?? ciSnapshot(config, request));
  let selected = { ...request };
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ...snapshot, status: 'unavailable' as const, reason: 'wait_timeout' };
    if (snapshot.status !== 'pending' && snapshot.status !== 'no-run') return snapshot;
    if (snapshot.run) {
      selected = { ...selected, run: String(snapshot.run.id) };
      if (snapshot.run.status === 'queued') {
        const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(snapshot.run.created_at)) / 1000));
        progress(`CI queued ${seconds}s · ${snapshot.run.html_url}\n`);
      }
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(interval, remaining)));
    if (Date.now() >= deadline) continue;
    interval = options.intervalMs ?? Math.min(interval * 2, 60000);
    snapshot = observe(ciSnapshot(config, selected));
  }
}
