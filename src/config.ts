import { resolve } from 'node:path';
import { z } from 'zod';

const capabilities = [
  'github.update', 'github.decision', 'production.overview', 'task.create', 'assignment.claim', 'work.submit',
  'check.record', 'check.run', 'review.record', 'acceptance.record', 'task.advance',
  'launch.request', 'launch.bind', 'capacity.snapshot', 'context.get', 'task.stop', 'task.resume',
] as const;
const evidenceKinds = ['work', 'check', 'review', 'acceptance'] as const;
const identifier = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const text = z.string().min(1);
const dictionary = <T extends z.ZodType>(schema: T) => z.record(identifier, schema);
const unique = <T>(values: T[]) => new Set(values).size === values.length;
const nonempty = <T>(values: Record<string, T>) => Object.keys(values).length > 0;
const ciSource = z.strictObject({
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  workflow: z.string().regex(/^[A-Za-z0-9_.-]+\.ya?ml$/),
  requiredJobs: z.array(z.string().trim().min(1)).min(1).refine(unique, 'Required jobs must be unique'),
});

const outcomeRows = z.array(z.strictObject({
  id: z.string().regex(/^[A-Z][A-Z0-9-]+$/), meaning: z.string().trim().min(1),
  source: z.enum(['ci', 'review', 'decision', 'result']), next: z.string().trim().min(1), requiredForDelivery: z.boolean().default(true),
})).min(1).refine(rows => unique(rows.map(row => row.id)), 'Outcome IDs must be unique')
  .refine(rows => rows.some(row => row.requiredForDelivery), 'At least one delivery criterion required');

const configSchema = z.strictObject({
  version: z.literal(1),
  projects: dictionary(z.strictObject({
    root: text,
    context: dictionary(text),
    verification: dictionary(z.strictObject({
      target: identifier,
      timeoutMs: z.number().int().min(1).max(1200000),
    })).optional(),
    t3ProjectId: text.optional(),
    githubReadiness: z.strictObject({
      repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
      bodyWriter: z.string().regex(/^[A-Za-z0-9-]+$/),
      requiredChecks: z.array(text).min(1).refine(unique, 'Check names must be unique'),
      ciSource: ciSource.optional(),
      decisionRoles: z.strictObject({ review: z.array(identifier).min(1), acceptance: z.array(identifier).min(1) }).optional(),
      pilot: z.strictObject({
        rootIssue: z.number().int().positive(),
        children: z.array(z.number().int().positive()).max(5).refine(unique, 'Child issues must be unique'),
      }).optional(),
      scopeLabel: text.optional(),
      contracts: dictionary(z.strictObject({ issue: z.number().int().positive(), scopeLabel: text, outcomes: outcomeRows })).optional(),
      taskDefaults: z.strictObject({ scopeLabel: text, outcomes: outcomeRows }).optional(),
      outcomes: outcomeRows,
    }).refine(value => !value.ciSource || value.ciSource.repository === value.repository, 'Readiness CI repository must match').optional(),
    deliveryAuthority: z.strictObject({
      kind: z.literal('delegated-product-owner'),
      threadId: z.string().trim().min(1),
      scope: z.string().trim().min(1),
    }).optional(),
  })).refine(nonempty, 'At least one project is required'),
  ciSource: ciSource.optional(),
  capacitySource: z.strictObject({
    command: z.array(z.string().min(1)).min(1).max(32),
    cwd: z.string().trim().min(1),
    cacheFile: z.string().trim().min(1),
  }).optional(),
  profiles: dictionary(z.strictObject({ provider: text, model: text }))
    .refine(nonempty, 'At least one profile is required'),
  roles: dictionary(z.strictObject({
    profile: identifier,
    tools: z.array(z.enum(capabilities)).refine(unique, 'Capabilities must be unique'),
  })).refine(nonempty, 'At least one role is required'),
  processes: dictionary(z.strictObject({
    initial: identifier,
    stages: dictionary(z.strictObject({
      role: identifier.nullable(),
      transitions: dictionary(z.strictObject({
        to: identifier,
        requires: z.array(z.enum(evidenceKinds)).refine(unique, 'Evidence requirements must be unique'),
      })),
    })),
  })).refine(nonempty, 'At least one process is required'),
  topology: z.strictObject({
    coordinator: identifier,
    observers: z.array(identifier).refine(unique, 'Observers must be unique'),
  }),
});

export type Capability = typeof capabilities[number];
export type EvidenceKind = typeof evidenceKinds[number];
export type FactoryConfig = z.infer<typeof configSchema>;

function reference<T>(items: Record<string, T>, key: string, label: string): T {
  if (!Object.hasOwn(items, key)) throw new Error(`Unknown ${label}: ${key}`);
  return items[key];
}

function reachable(config: FactoryConfig['processes'][string], start: string): Set<string> {
  const visited = new Set<string>();
  const pending = [start];
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    pending.push(...Object.values(config.stages[current].transitions).map((transition) => transition.to));
  }
  return visited;
}

function validateProcess(process: FactoryConfig['processes'][string], config: FactoryConfig): void {
  reference(process.stages, process.initial, 'initial stage');
  const terminals = new Set<string>();
  for (const [name, stage] of Object.entries(process.stages)) {
    const transitions = Object.values(stage.transitions);
    if (stage.role === null) {
      if (transitions.length !== 0) throw new Error(`Terminal stage has transitions: ${name}`);
      terminals.add(name);
    } else {
      reference(config.roles, stage.role, 'stage role');
      if (transitions.length === 0) throw new Error(`Active stage has no transitions: ${name}`);
    }
    for (const transition of transitions) reference(process.stages, transition.to, 'transition stage');
  }
  const fromInitial = reachable(process, process.initial);
  for (const name of Object.keys(process.stages)) {
    if (!fromInitial.has(name)) throw new Error(`Unreachable stage: ${name}`);
    if (![...reachable(process, name)].some((stage) => terminals.has(stage))) {
      throw new Error(`Stage cannot reach completion: ${name}`);
    }
  }
}

/** Parse trusted factory configuration and reject invalid topology before opening a database. */
export function parseConfig(input: unknown, baseDirectory = process.cwd()): FactoryConfig {
  const config = configSchema.parse(input);
  for (const project of Object.values(config.projects)) project.root = resolve(baseDirectory, project.root);
  if (config.capacitySource) {
    config.capacitySource.cwd = resolve(baseDirectory, config.capacitySource.cwd);
    config.capacitySource.cacheFile = resolve(baseDirectory, config.capacitySource.cacheFile);
  }
  for (const role of Object.values(config.roles)) reference(config.profiles, role.profile, 'profile');
  const coordinator = reference(config.roles, config.topology.coordinator, 'coordinator role');
  if (coordinator.tools.some((tool) => ['github.decision', 'assignment.claim', 'context.get', 'work.submit', 'check.record', 'check.run', 'review.record', 'acceptance.record'].includes(tool))) {
    throw new Error('Coordinator cannot own specialist assignments, read domain context or submit specialist evidence');
  }
  for (const observer of config.topology.observers) {
    const role = reference(config.roles, observer, 'observer role');
    if (role.tools.some((tool) => !['production.overview', 'capacity.snapshot'].includes(tool))) {
      throw new Error(`Observer supports overview and capacity only: ${observer}`);
    }
  }
  for (const process of Object.values(config.processes)) validateProcess(process, config);
  return config;
}
