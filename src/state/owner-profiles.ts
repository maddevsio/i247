import { isDeepStrictEqual } from 'node:util';
import type { FactoryConfig } from '../config/config.js';
import { invocationConfigFlag } from '../config/source.js';
import { coreStore } from '../config/state/core-store.js';
import type { CoreState } from '../config/state/schema.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { quote } from '../onboarding/process.js';

export function resolvedRoleProfiles(config: Pick<FactoryConfig, 'roles' | 'profiles'>) {
  return Object.fromEntries(Object.entries(config.roles).sort(([left], [right]) => left.localeCompare(right))
    .map(([role, definition]) => {
      const { provider, model, effort, options } = config.profiles[definition.profile];
      return [role, { provider, model, effort: effort ?? null, options: options ?? {} }];
    }));
}

export function readProfileApprovalState(config: FactoryConfig) {
  try { return coreStore(config).read(); }
  catch { return undefined; }
}

export function recordProfileApproval(config: FactoryConfig, value: string, source: string) {
  const assignments = resolvedRoleProfiles(config);
  if (value !== JSON.stringify(assignments) || !source.trim()) {
    throw new VerbRefusal('Provide the exact current role profile map in --value and the explicit OWNER instruction in --text. Rerun setup to review the current profiles.');
  }
  return coreStore(config).update((state, save) => {
    if (state?.lifecycle !== 'initialized') throw new VerbRefusal('Initialize installation state before recording OWNER profile approval.');
    const approval = { assignments, source, recordedAt: new Date().toISOString() };
    state.ownerProfiles = { ...state.ownerProfiles, approval };
    save(state);
    return approval;
  });
}

export function profileApprovalPlan(config: FactoryConfig, state: CoreState | undefined) {
  const assignments = resolvedRoleProfiles(config);
  const approved = state?.ownerProfiles?.approval?.assignments;
  const changed = Object.entries(assignments).filter(([role, current]) => !isDeepStrictEqual(approved?.[role], current));
  const removed = Object.keys(approved ?? {}).filter(role => !Object.hasOwn(assignments, role));
  const selector = invocationConfigFlag(config);
  const command = `i247 state approve-profiles${selector} --role ROLE --session ACTUAL_SESSION --value ${quote(JSON.stringify(assignments))} --text OWNER_INSTRUCTION`;
  return { assignments, command, required: bootstrapProfileApprovalRequired(config, state) && Boolean(changed.length || removed.length),
    changes: [...changed.map(([role, current]) => ({ role, approved: approved?.[role] ?? null, current })),
      ...removed.map(role => ({ role, approved: approved![role], current: null }))] };
}

function bootstrapProfileApprovalRequired(config: FactoryConfig, state: CoreState | undefined): boolean {
  if (!state?.ownerProfiles?.required) return false;
  // A managed standalone receipt records a role that has already been started.
  return Object.entries(config.topology.actors).some(([role, actor]) => {
    if (actor.placement !== 'standalone') return false;
    const receipt = state.bindings[role]?.placement;
    return receipt?.kind !== 'standalone' || receipt.role !== role;
  });
}

export function preserveCompletedBootstrap(config: FactoryConfig, state: CoreState) {
  if (state.ownerProfiles?.required && !bootstrapProfileApprovalRequired(config, state)) {
    delete state.ownerProfiles.required;
  }
}
