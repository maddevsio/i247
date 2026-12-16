import { applyOrcaSchedule, requireRetiredOwners } from './orca-schedule.js';
import type { CliContext } from '../cli/input.js';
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

function requireOwner(config: FactoryConfig, role: string, session: string, owner: string, backend: 'orca' | 't3') {
  if (owner !== role) throw new VerbRefusal('Only the declared schedule owner may apply it.');
  const caller = resolveBinding(config, role);
  const actual = backend === 't3' ? caller.threadId : caller.session?.sessionId;
  if (actual !== session || caller.mismatch || caller.registered?.status === 'stale') {
    throw new VerbRefusal('Observe and reconcile the current owner session before applying a native schedule.');
  }
}

export async function applyT3ScheduleCli(config: FactoryConfig, values: CliContext['values'], output: CliContext['output']) {
  const { path, id, role, session } = applyIdentity(values);
  authorize(config, { role, sessionId: session }, 'config.operational');
  const desired = config.scheduling?.schedules[id];
  if (desired?.backend === 'orca') {
    requireOwner(config, role, session, desired.owner, 'orca');
    requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
    const result = await applyOrcaSchedule(config, id, desired, session);
    output(result ?? null, () => result ? `Orca ${result.receipt.schedulerId} · ${result.receipt.enabled ? 'enabled' : 'disabled'}\n` : 'No native Orca timer observed\n');
    return;
  }
  const row = selectT3Schedule(config, id);
  requireOwner(config, role, session, row.desired.owner, 't3');
  const state = coreStore(config).read();
  if (state?.lifecycle !== 'initialized' || state.recovery.hold || state.stop?.active) {
    throw new VerbRefusal('T3 schedule apply requires initialized installation state and an explicit release of any recovery or STOP hold.');
  }
  requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
  await requireRetiredOwners(config, state, id, 't3');
  const result = await applyT3Schedule(config, row);
  output(result, () => `${result.action} · ${renderT3Schedule(result)}\n`);
}
