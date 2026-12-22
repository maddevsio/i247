import type { CliContext } from '../../cli/input.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { observeT3 } from '../../ade/t3/observe.js';

export async function runT3Observe(context: CliContext) {
  if (context.positionals.length !== 1) throw new VerbRefusal('Usage: i247 observe-orchestration [--thread id]');
  const thread = context.values.thread as string | undefined;
  const result = await observeT3(thread);
  context.output(result, () => {
    const count = result.kind === 't3-queue' ? `${result.queue.length} queued runs` : `${result.tasks.length} schedules`;
    return `T3 ${result.serverVersion} (Orchestrator V${result.orchestrationProtocolVersion}) · ${count}\nnext: Use --format json for the full observation.\n`;
  });
}
