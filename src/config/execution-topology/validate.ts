import { executionTopologySchema, type ExecutionTopologyConfig } from './schema.js';

/** Placement belongs to the configured role ID, independently of permissions and runtime instances. */
export type ExecutionRole = Readonly<ExecutionTopologyConfig['actors'][string]>;
type Graph = Readonly<Omit<ExecutionTopologyConfig, 'actors'> & {
  actors: Readonly<Record<string, ExecutionRole>>;
}>;
export type ExecutionTopologyInput = Readonly<{
  configuredRoles: readonly string[];
  actors: Graph['actors'];
} & Partial<Omit<ExecutionTopologyConfig, 'actors'>>>;

type Diagnostic = { path: string; problem: string; correction: string };
type Validation = { valid: true; graph: Graph } | { valid: false; diagnostics: Diagnostic[] };

/** Validate the owning in-memory graph; callers map canonical configuration into this input.
 * Neither placement nor coordinating responsibility grants capabilities or launches sessions.
 * Input is never mutated; a successful graph has detached actor records.
 */
export function validateExecutionTopology(input: ExecutionTopologyInput): Validation {
  const diagnostics: Diagnostic[] = [];
  const configured = new Set(input.configuredRoles);
  for (const role of configured) {
    if (!Object.hasOwn(input.actors, role)) diagnostics.push({
      path: `actors.${role}`, problem: `Missing placement for configured role ${role}`,
      correction: 'Specify standalone placement or delegate placement with one configured parent role',
    });
  }
  for (const [id, role] of Object.entries(input.actors)) {
    if (!configured.has(id)) diagnostics.push({
      path: `actors.${id}`, problem: `Unknown configured role ${id}`,
      correction: 'Use an existing configured role ID or remove this placement',
    });
    validateParent(id, role, configured, input.actors, diagnostics);
  }
  for (const field of executionTopologySchema.keyof().options) {
    if (field !== 'actors') validateSelector(input, field, diagnostics);
  }
  const { coordinator, entrypoint } = input;
  if (entrypoint !== undefined && Object.hasOwn(input.actors, entrypoint) && input.actors[entrypoint].placement !== 'standalone') diagnostics.push({
    path: 'entrypoint', problem: `Entrypoint ${entrypoint} is a delegate`,
    correction: 'Select a standalone role as the preferred cold-start entrypoint',
  });
  validateCycles(input.actors, diagnostics);
  if (diagnostics.length || coordinator === undefined || entrypoint === undefined) return { valid: false, diagnostics };
  return { valid: true, graph: {
    actors: Object.fromEntries(Object.entries(input.actors).map(([id, role]) => [id, { ...role }])),
    coordinator, entrypoint,
  } };
}

function validateSelector(input: ExecutionTopologyInput, field: keyof Omit<ExecutionTopologyConfig, 'actors'>, diagnostics: Diagnostic[]) {
  const selected = input[field];
  if (selected !== undefined && Object.hasOwn(input.actors, selected)) return;
  diagnostics.push({
    path: field, problem: selected === undefined ? `Missing ${field} actor selector` : `Unknown ${field} actor ${selected}`,
    correction: `Set topology.${field} to one existing configured actor ID`,
  });
}

function validateParent(id: string, role: ExecutionRole, configured: Set<string>, roles: ExecutionTopologyInput['actors'], diagnostics: Diagnostic[]) {
  const path = `actors.${id}.parent`;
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

function validateCycles(roles: ExecutionTopologyInput['actors'], diagnostics: Diagnostic[]) {
  const finished = new Set<string>();
  for (const start of Object.keys(roles)) {
    const chain: string[] = [];
    const positions = new Map<string, number>();
    let id: string | undefined = start;
    while (id !== undefined && Object.hasOwn(roles, id) && !finished.has(id)) {
      const position = positions.get(id);
      if (position !== undefined) {
        const cycle = [...chain.slice(position), id];
        diagnostics.push({ path: `actors.${id}.parent`, problem: `Parent cycle: ${cycle.join(' -> ')}`, correction: 'Remove a parent edge in this cycle or make one role standalone' });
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
