import { z } from 'zod';
import { authorize, type Actor } from '../config/authorization.js';
import { readCodexLimits } from './capacity-codex-session.js';
import { codexQuota } from './capacity-codex.js';
import type { FactoryConfig } from '../config/config.js';
import { withResetStore, type ResetLedger } from './capacity-reset-store.js';
import { prepareReset } from './capacity-reset-plan.js';
import { readClaudeReset } from './claude-reset.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const outcomeSchema = z.object({ outcome: z.enum(['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed']) });
type Attempt = ResetLedger['attempts'][number];

/** Only this explicit coordinator operation may cross the provider's write boundary. */
export async function consumeCapacityReset(config: FactoryConfig, actor: Actor, project: string, provider: string, retry = false) {
  authorize(config, actor, 'capacity.snapshot');
  if (actor.role !== config.topology.coordinator) throw new VerbRefusal('Only the coordinator may consume a reset');
  if (provider !== 'codex' && provider !== 'claude') throw new VerbRefusal('Provider reset consumption unavailable; keep display-only and apply fallback');
  if (!config.projects[project]?.capacity.throttle?.providers[provider]) throw new VerbRefusal('Configured reset policy required');
  if (provider === 'claude') return consumeClaude(config, project, retry);
  return withResetStore(provider, async (ledger, save) => {
    let attempt!: Attempt;
    let guardFailure: unknown;
    const reading = await readCodexLimits(reading => {
      try {
        attempt = prepareReset(config, project, provider, reading.identity, codexQuota(reading.limits), ledger, retry).attempt;
        save(); // Durable intent precedes the provider request, including explicit retries.
        return attempt.id;
      } catch (error) { guardFailure = error; throw error; }
    });
    if (guardFailure) throw guardFailure;
    if (reading.failure) throw new VerbRefusal('Reset observation or execution failed; retry explicitly with --retry');
    const result = outcomeSchema.safeParse(reading.limits);
    if (!result.success) throw new VerbRefusal('Reset outcome unknown; retry explicitly with --retry');
    attempt.state = result.data.outcome;
    save();
    return { provider, outcome: attempt.state, idempotencyKey: attempt.id,
      remainingBankedResets: attempt.state === 'reset' ? attempt.remaining - 1 : null,
      report: `${provider} reset ${attempt.state}; banked resets ${attempt.state === 'reset' ? attempt.remaining - 1 : 'unknown'}; report to supervisor` };
  });
}


async function consumeClaude(config: FactoryConfig, project: string, retry: boolean) {
  return withResetStore('claude', async (ledger, save) => {
    try {
      const reading = await readClaudeReset();
      const { attempt, replay } = prepareReset(config, project, 'claude', reading.identity, reading.quota, ledger, retry);
      const grant = replay ? attempt.grant : reading.selectGrant(attempt.window);
      if (!grant) throw new VerbRefusal('Claude reset grant unavailable; never reselect a pending grant');
      attempt.binding = reading.binding;
      attempt.grant = grant;
      save();
      const result = await reading.consume(attempt.id, grant);
      attempt.state = result.outcome;
      save();
      return { provider: 'claude', outcome: result.outcome, remainingBankedResets: result.remaining,
        report: `claude reset ${result.outcome}; banked resets ${result.remaining ?? 'unknown'}; report to supervisor` };
    } catch {
      return { provider: 'claude', outcome: 'unknown', fallback: 'narrow', remainingBankedResets: null,
        report: 'claude reset unavailable or uncertain; apply narrow; retry explicitly with --retry' };
    }
  });
}
