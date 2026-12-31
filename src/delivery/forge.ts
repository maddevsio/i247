/** The delivery flow owns ordering; a forge owns external observations and effects. */
export type DeliveryPull = {
  merged: boolean;
  mergeCommit?: string | null;
  head: { sha: string; ref: string; repo: { full_name: string } };
  base: { ref: string };
};
export type DeliveryVerification = { pr: number; head: string; expectedBase: string | null; testedMerge: string | null;
  testedTree?: string | null; actualTree?: string | null; mergeCommit: string | null; actualParent: string | null; status: 'matched' | 'mismatch' | 'unknown'; warning: string | null };
export interface DeliveryForge {
  readiness(): DeliveryPull;
  freshness(head: string): void;
  merge(head: string, base: string): void;
  pull(): DeliveryPull;
  verification(pull: DeliveryPull): DeliveryVerification;
  confirmed?(pull: DeliveryPull, verification: DeliveryVerification | null): void;
  cleanup(head: DeliveryPull['head']): string;
  issue(): { state: string; body: string };
  close(): void;
  record(sha: string, body: string, merge?: string | null): void;
  labels(base: string, replay?: boolean): { target: 'issue' | 'prs'; message: string } | null;
  dependents(): { promoted: number[]; deferred: { issue: number; reason: string }[]; discoveryError: string | null };
}
