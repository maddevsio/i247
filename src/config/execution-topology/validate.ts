/** Normalized role placement, independent of profiles, permissions and runtime instances. */
export type ExecutionRole = Readonly<{
  placement: 'standalone' | 'delegate';
  parent?: string;
  coordinating?: boolean;
  entrypoint?: boolean;
}>;

export type ExecutionTopologyInput = Readonly<{
  configuredRoles: readonly string[];
  roles: Readonly<Record<string, ExecutionRole>>;
}>;

type Diagnostic = { path: string; problem: string; correction: string };
type Graph = Readonly<{
  roles: Readonly<Record<string, ExecutionRole>>;
  coordinator: string;
  entrypoint: string;
}>;
type Validation = { valid: true; graph: Graph } | { valid: false; diagnostics: Diagnostic[] };

/** Validate the owning in-memory graph; callers map canonical configuration into this input.
 * Neither placement nor coordinating responsibility grants capabilities or launches sessions.
 * Input is never mutated; a successful graph has detached role records.
 */
export function validateExecutionTopology(input: ExecutionTopologyInput): Validation {
  const diagnostics: Diagnostic[] = [];
  const configured = new Set(input.configuredRoles);
  for (const role of configured) {
    if (!Object.hasOwn(input.roles, role)) diagnostics.push({
      path: `roles.${role}`, problem: `Missing placement for configured role ${role}`,
      correction: 'Specify standalone placement or delegate placement with one configured parent role',
    });
  }
  for (const [id, role] of Object.entries(input.roles)) {
    if (!configured.has(id)) diagnostics.push({
      path: `roles.${id}`, problem: `Unknown configured role ${id}`,
      correction: 'Use an existing configured role ID or remove this placement',
    });
    validateParent(id, role, configured, input.roles, diagnostics);
  }
  const coordinator = selectRole(input.roles, 'coordinating', diagnostics);
  const entrypoint = selectRole(input.roles, 'entrypoint', diagnostics);
  if (entrypoint !== undefined && input.roles[entrypoint].placement !== 'standalone') diagnostics.push({
    path: `roles.${entrypoint}.entrypoint`, problem: `Entrypoint ${entrypoint} is a delegate`,
    correction: 'Select a standalone role as the preferred cold-start entrypoint',
  });
  validateCycles(input.roles, diagnostics);
  if (diagnostics.length || coordinator === undefined || entrypoint === undefined) return { valid: false, diagnostics };
  return { valid: true, graph: {
    roles: Object.fromEntries(Object.entries(input.roles).map(([id, role]) => [id, { ...role }])),
    coordinator, entrypoint,
  } };
}

function selectRole(roles: ExecutionTopologyInput['roles'], field: 'coordinating' | 'entrypoint', diagnostics: Diagnostic[]) {
  const selected = Object.keys(roles).filter(id => roles[id][field] === true);
  if (selected.length === 1) return selected[0];
  diagnostics.push({
    path: field, problem: selected.length ? `Ambiguous ${field} roles: ${selected.join(', ')}` : `Missing ${field} role`,
    correction: `Mark exactly one configured role with ${field}: true`,
  });
}

function validateParent(id: string, role: ExecutionRole, configured: Set<string>, roles: ExecutionTopologyInput['roles'], diagnostics: Diagnostic[]) {
  const path = `roles.${id}.parent`;
  if (role.placement === 'standalone') {
    if (role.parent !== undefined) diagnostics.push({ path, problem: `Standalone role ${id} has a parent`, correction: 'Remove the parent or change placement to delegate' });
    return;
  }
  if (role.parent === undefined) {
    diagnostics.push({ path, problem: `Delegate role ${id} has no parent`, correction: 'Specify one configured parent role' });
  } else if (role.parent === id) {
    diagnostics.push({ path, problem: `Role ${id} is its own parent`, correction: 'Select a different configured parent role' });
  } else if (!configured.has(role.parent) || !Object.hasOwn(roles, role.parent)) {
    diagnostics.push({ path, problem: `Unknown parent role ${role.parent}`, correction: 'Select a configured role with an explicit placement' });
  }
}

function validateCycles(roles: ExecutionTopologyInput['roles'], diagnostics: Diagnostic[]) {
  const finished = new Set<string>();
  for (const start of Object.keys(roles)) {
    const chain: string[] = [];
    const positions = new Map<string, number>();
    let id: string | undefined = start;
    while (id !== undefined && Object.hasOwn(roles, id) && !finished.has(id)) {
      const position = positions.get(id);
      if (position !== undefined) {
        const cycle = [...chain.slice(position), id];
        diagnostics.push({ path: `roles.${id}.parent`, problem: `Parent cycle: ${cycle.join(' -> ')}`, correction: 'Remove a parent edge in this cycle or make one role standalone' });
        break;
      }
      positions.set(id, chain.length);
      chain.push(id);
      const role: ExecutionRole = roles[id];
      id = role.placement === 'delegate' ? role.parent : undefined;
    }
    for (const role of chain) finished.add(role);
  }
}
