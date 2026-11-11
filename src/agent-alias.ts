/** Public agent identity is stable within the issue's work cycle. */
export function agentAlias(role: string, issue: number, cycle: number, ordinal = 1) {
  return `${role}-${issue}${cycle > 1 ? `-c${cycle}` : ''}${ordinal > 1 ? `-${ordinal}` : ''}`;
}

/** Preserve recorded replacement ordinals while normalizing legacy owner labels. */
export function assignmentAlias(issue: number, assignment: { role: string; workCycle: number; owner: string }) {
  const base = agentAlias(assignment.role, issue, assignment.workCycle);
  return new RegExp(`^${base}(?:-[0-9]+)?$`).test(assignment.owner) ? assignment.owner : base;
}
