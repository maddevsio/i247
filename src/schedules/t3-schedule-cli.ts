import type { CliContext } from '../cli/cli-input.js';
import { authorize } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { resolveBinding } from '../config/state/bindings.js';
import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { applyT3Schedule, renderT3Schedule, selectT3Schedule } from './t3-schedule-reconcile.js';

function applyIdentity(values: CliContext['values']) {
  const { config: path, id, role, session } = values;
  if (!path || !id || !role || !session || values['input-file'] || values['dry-run'] || values['tick-seconds']) {
    throw new VerbRefusal('schedule apply requires --id, trusted --role and --session; use no receipt or loop options.');
  }
  return { path, id, role, session };
}

export async function applyT3ScheduleCli(config: FactoryConfig, values: CliContext['values'], output: CliContext['output']) {
  const { path, id, role, session } = applyIdentity(values);
  authorize(config, { role, sessionId: session }, 'config.operational');
  const row = selectT3Schedule(config, id);
  if (row.desired.owner !== role) throw new VerbRefusal('Only the declared schedule owner may apply it.');
  const caller = resolveBinding(config, role);
  if (caller.threadId !== session || caller.mismatch || caller.registered?.status === 'stale') {
    throw new VerbRefusal('Observe and reconcile the current owner session before applying a T3 schedule.');
  }
  const state = coreStore(config).read();
  if (state?.lifecycle !== 'initialized' || state.recovery.hold || state.stop?.active) {
    throw new VerbRefusal('T3 schedule apply requires initialized installation state and an explicit release of any recovery or STOP hold.');
  }
  requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
  const result = await applyT3Schedule(config, row);
  output(result, () => `${result.action} · ${renderT3Schedule(result)}\n`);
}
