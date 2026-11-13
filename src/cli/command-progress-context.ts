import { AsyncLocalStorage } from 'node:async_hooks';

export type DeliveryCounters = { calls: number | null; writes: number | null; points: number | null };
type Phase = { name: string; started: number; counters: DeliveryCounters };
export type Wait = { what: string; owner?: string; ageMs?: number };
type Waiting = Wait & { started: number; timer: ReturnType<typeof setInterval> };
export type Reporter = {
  owner?: string; command: string; clock: () => number; counters: () => DeliveryCounters; write: (line: string) => void;
  started: number; initial: DeliveryCounters; phase?: Phase; waiting?: Waiting;
};

/** Phase reporting and wait heartbeats share one invocation context. */
export const progressReporters = new AsyncLocalStorage<Reporter>();
