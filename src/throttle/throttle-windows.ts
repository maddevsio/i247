import type { CapacitySnapshot } from '../capacity/capacity-schema.js';

type Window = CapacitySnapshot['products'][number]['quota']['pools'][number]['windows'][number];

/** Anonymous pools have no stable identity: recovery needs every active matching window. */
export function aggregateThrottleWindows(windows: Window[], now: number) {
  const active = windows.filter(window => window.resets_at === null || Date.parse(window.resets_at) > now);
  const known = active.filter(window => window.remaining_percent !== null && window.state !== 'expired_window');
  const remaining = known.length ? Math.min(...known.map(window => window.remaining_percent!)) : null;
  const reset = active.length && active.every(window => window.resets_at !== null)
    ? active.map(window => window.resets_at!).sort((a, b) => Date.parse(b) - Date.parse(a))[0] : null;
  return { remaining, reset, complete: active.length > 0 && known.length === active.length };
}

/** A changed selected pool/reset cannot shorten established conservative reset evidence. */
export function throttleResetHorizon(previous: string | null, current: string | null): string | null {
  if (previous === null || current === null) return null;
  return Date.parse(previous) >= Date.parse(current) ? previous : current;
}
