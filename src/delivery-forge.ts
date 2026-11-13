/** The delivery flow owns ordering; a forge owns external observations and effects. */
export type DeliveryPull = {
  merged: boolean;
  head: { sha: string; ref: string; repo: { full_name: string } };
  base: { ref: string };
};
export interface DeliveryForge {
  readiness(): DeliveryPull;
  compareBase(head: string): { ref: string; behind: number };
  merge(head: string): void;
  pull(): DeliveryPull;
  references(base: string, head: string): void;
  cleanup(head: DeliveryPull['head']): string;
  issue(): { state: string; body: string };
  close(): void;
  record(sha: string, body: string): void;
  labels(base: string): { target: 'issue' | 'prs'; message: string } | null;
  dependents(): { promoted: number[]; deferred: { issue: number; reason: string }[]; discoveryError: string | null };
}
