import { VerbRefusal } from '../model/verb-refusal.ts';

export class GithubRateLimit extends VerbRefusal {}

export class GithubTransient extends VerbRefusal {
  readonly retryAfterMs?: number;
  constructor(message: string, retryAfterMs?: number) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}
