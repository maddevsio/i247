/** Explicit, caller-supplied facts; null means the input set is not known to be complete. */
type Owner = { assignmentId: string | null; owner: string; reference: string; resources: string[] | null };
type Dependency = { reference: string; satisfied: boolean | null };
type Execution = { startedAt: string | null; progressedAt: string | null; checkpointDue: string | null;
  wait: string | null; next: string | null; resources: string[] | null };
type Input = { reference: string; assignmentId: string | null; owner: string | null; execution: Execution | null; progressLimitMs: number | null;
  dependencies: { items: Dependency[]; complete: boolean } | null; active: { items: Owner[]; complete: boolean } | null };
type State = 'yes' | 'no' | 'unknown';
type Observation = { state: State; reason: string; references: string[]; next: string };

const fact = (state: State, reason: string, references: string[], next: string): Observation => ({ state, reason, references, next });

function checkpointTiming(input: Input, now: number) {
  const execution = input.execution;
  const due = execution?.checkpointDue ? Date.parse(execution.checkpointDue) : null;
  const progress = execution?.progressedAt ?? execution?.startedAt ?? null;
  const age = progress === null ? null : now - Date.parse(progress);
  const stale = age !== null && input.progressLimitMs !== null && age >= input.progressLimitMs;
  return { due, age, stale };
}

function overdueStatus(input: Input, now: number) {
  const refs = [input.reference];
  const { due, age, stale } = checkpointTiming(input, now);
  return due !== null && now >= due || stale
    ? fact('yes', due !== null && now >= due ? 'checkpoint_due' : 'progress_stale', refs, 'Ask the owner for a substantive checkpoint')
    : due === null || age === null || input.progressLimitMs === null
      ? fact('unknown', 'timing_unknown', refs, 'Obtain checkpoint and configured progress limit')
      : fact('no', 'within_limits', refs, 'Wait for the next checkpoint');
}

function waitStatus(execution: Input['execution'], refs: string[]) {
  return !execution ? fact('unknown', 'execution_unknown', refs, 'Obtain owner checkpoint')
    : execution.wait ? fact('yes', 'explicit_wait', refs, execution.next ?? `Resolve wait: ${execution.wait}`)
      : fact('no', 'no_explicit_wait', refs, execution.next ?? 'Obtain next checkpoint');
}

function resourceMatches(input: Input) {
  const execution = input.execution;
  return input.active?.items.flatMap(owner => input.assignmentId && owner.assignmentId && owner.assignmentId !== input.assignmentId ? owner.resources?.filter(resource => execution?.resources?.includes(resource))
    .map(resource => ({ resource, owner: owner.owner, reference: owner.reference })) ?? [] : []) ?? [];
}

function resourcesUnknown(input: Input) {
  const execution = input.execution;
  return !input.assignmentId || !execution?.resources || !input.active?.complete || input.active.items.some(owner => !owner.assignmentId || owner.assignmentId !== input.assignmentId && owner.resources === null);
}

function conflictStatus(input: Input) {
  const refs = [input.reference];
  const matches = resourceMatches(input);
  const unknownResources = resourcesUnknown(input);
  const conflicts = conflictObservation(matches, unknownResources, refs);
  return { ...conflicts, matches };
}

function conflictObservation(matches: ReturnType<typeof resourceMatches>, unknownResources: boolean, refs: string[]) {
  return matches.length ? fact('yes', 'resource_conflict', matches.map(match => match.reference), 'Coordinate the named resource with its owner')
    : unknownResources ? fact('unknown', 'resources_unknown', refs, 'Obtain complete resource and active-owner facts')
      : fact('no', 'resources_disjoint', refs, 'Resources do not conflict');
}

function admissionStatus(input: Input, conflicts: ReturnType<typeof conflictStatus>) {
  const refs = [input.reference];
  const blocked = input.dependencies?.items.filter(dependency => dependency.satisfied === false) ?? [];
  const unknownDependencies = !input.dependencies?.complete || input.dependencies.items.some(dependency => dependency.satisfied === null);
  return blocked.length ? fact('no', 'dependency_blocked', blocked.map(dependency => dependency.reference), 'Resolve the named dependencies')
    : conflicts.state === 'yes' ? fact('no', 'resource_conflict', conflicts.references, conflicts.next)
      : !input.owner || unknownDependencies || conflicts.state === 'unknown' ? fact('unknown', 'admission_inputs_unknown', refs, 'Obtain ownership, dependencies and active resources')
        : fact('yes', 'dependencies_and_resources_clear', refs, 'Work may be admitted subject to runtime capacity');
}

/** Advice only: complete inputs and an injected clock are necessary for a positive admission. */
export function evaluateAdvisory(input: Input, now: number) {
  const overdue = overdueStatus(input, now);
  const wait = waitStatus(input.execution, [input.reference]);
  const conflicts = conflictStatus(input);
  const admission = admissionStatus(input, conflicts);
  return { overdue, wait: { ...wait, detail: input.execution?.wait ?? null }, conflicts, admission };
}
