import { defaultPolicy, policySchema, validatePolicy } from './policy.js';
import { VerbRefusal } from './verb-refusal.js';
import { maximumMetadataBudgetBytes } from './body-budget.js';
import { resolve } from 'node:path';
import { statSync } from 'node:fs';
import { z } from 'zod';
import { throttleSchema } from './throttle-schema.js';

export const capabilitySchema = z.enum(['github.update', 'github.decision', 'capacity.snapshot', 'verification.run', 'work.submit', 'review.record', 'acceptance.record']);
const language = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).max(64);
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

export const configSchema = z.strictObject({
  version: z.literal(1),
  policy: policySchema.partial().prefault({}),
  harnessSmoke: z.array(z.strictObject({ project: identifier, config: text, issue: z.number().int().positive(), pr: z.number().int().positive() })).min(1).optional(),
  t3: z.strictObject({ environmentId: z.string().trim().min(1).regex(/^[A-Za-z0-9-]+$/) }).optional(),
  projects: dictionary(z.strictObject({
    root: text,
    operational: z.discriminatedUnion('driver', [
      z.strictObject({ driver: z.literal('file'), path: text }),
      z.strictObject({ driver: z.literal('github-variables') }),
    ]).optional(),
    ci: z.strictObject({
      runners: z.number().int().positive().default(1).meta({ operational: true }),
      precedence: z.enum(['always', 'cancel-when-saturated', 'never']).default('always').meta({ operational: true }),
      localCheck: z.enum(['full', 'quick']).default('full'),
    }).prefault({}),
    decisions: text.default('docs/adr'),
    policy: policySchema.partial().prefault({}),

    priorities: z.array(z.union([identifier, z.strictObject({ name: identifier, option: text.optional(), rank: z.number().finite().optional(),
      blocksOtherDeliveries: z.boolean().optional(), ciPrecedence: z.boolean().optional(), useCapacityReserve: z.boolean().optional(),
    })])).min(1).refine(values => unique(values.map(value => typeof value === 'string' ? value : value.name)), 'Priorities must be unique')
      .default([{ name: 'critical', rank: 100, blocksOtherDeliveries: true, ciPrecedence: true, useCapacityReserve: true },
        { name: 'high', rank: 80 }, { name: 'medium', rank: 50 }, { name: 'low', rank: 20 }]),
    findingClasses: z.array(identifier).min(1).refine(unique, 'Finding classes must be unique').default(['race', 'stall', 'status-lie', 'contract', 'env', 'process', 'safety']),
    operatingRules: z.array(z.strictObject({
      id: identifier, text: z.string().trim().min(1).max(300),
      appliesTo: z.array(identifier).min(1).refine(unique, 'Rule roles must be unique'),
      until: z.string().regex(/^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#[1-9][0-9]*$/).nullable(),
      source: z.string().trim().min(1),
    })).refine(rows => unique(rows.map(row => row.id)), 'Rule IDs must be unique').optional(),
    language: language.default('en'),
    context: dictionary(text),
    verification: dictionary(z.strictObject({
      target: identifier,
      timeoutMs: z.number().int().min(1).max(1200000),
    })).optional(),
    capacity: z.strictObject({ github: z.strictObject({ reserve: z.number().int().nonnegative().default(1500), graphqlReserve: z.number().int().nonnegative().default(1500) }).prefault({}), throttle: throttleSchema.optional() }).prefault({}),
    deliveryQueue: z.strictObject({
      stateDirectory: text.default('.state/delivery-queue'), gitTimeoutMs: z.number().int().positive().default(30000),
      ciPollIntervalMs: z.number().int().positive().default(60000), ciWaitTimeoutMs: z.number().int().positive().default(1800000),
      commitAuthorName: z.string().trim().min(1).regex(/^[^\r\n<>]+$/).default('Project 24-7 factory'),
      commitAuthorEmail: z.email().default('factory@i247.invalid'),
    }).prefault({}),
    t3ProjectId: text.optional(),
    githubReadiness: z.strictObject({
      testFixture: z.boolean().default(false),
      repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
      metadataBudgetBytes: z.number().int().positive().max(maximumMetadataBudgetBytes).optional(),
      progressLimitMs: z.number().int().positive().optional(),
      bodyWriter: z.string().regex(/^[A-Za-z0-9-]+$/),
      issueStateLabels: z.strictObject({ 'in-progress': z.strictObject({ name: text, color: z.string().regex(/^[a-fA-F0-9]{6}$/) }) }).optional(),
      stateLabels: z.record(z.enum(['in-progress', 'in-review', 'changes-requested', 'in-acceptance', 'ready-to-deliver', 'needs-update']),
        z.strictObject({ name: text, color: z.string().regex(/^[a-fA-F0-9]{6}$/) })).refine(labels => unique(Object.values(labels).map(label => label.name)), 'State label names must be unique').optional(),
      requiredChecks: z.array(text).min(1).refine(unique, 'Check names must be unique'),
      ciSource: ciSource.optional(),
      decisionRoles: z.strictObject({ review: z.array(identifier).min(1), acceptance: z.array(identifier).min(1) }).optional(),
      decisions: dictionary(z.strictObject({
        roles: z.array(identifier).min(1).refine(unique, 'Decision roles must be unique'),
        carryOverOnBaseMerge: z.boolean().default(true).optional(),
        criterion: z.string().regex(/^[A-Z][A-Z0-9-]+$/),
        marker: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/).default('Review'),
        verdicts: z.strictObject({ positive: identifier, negative: identifier }).refine(v => v.positive !== v.negative, 'Decision verdicts must differ').default({ positive: 'approve', negative: 'changes' }),
        required: z.enum(['all', 'any']).default('any'), kind: z.enum(['agent', 'human']).default('agent'),
        guidance: z.enum(['code-review', 'product']).default('code-review'), humanHandoff: z.boolean().default(false),
      })).refine(values => unique(Object.values(values).flatMap(v => v.roles)), 'Each decision role must select one purpose').optional(),
      taskDefaults: z.strictObject({ scopeLabel: text, outcomes: outcomeRows }).optional(),
    }).refine(value => !value.ciSource || value.ciSource.repository === value.repository, 'Readiness CI repository must match').optional(),
    supervisor: z.strictObject({ threadId: z.string().trim().min(1).meta({ operational: true }) }).optional(),
    deliveryAuthority: z.strictObject({
      kind: z.literal('delegated-product-owner'),
      threadId: z.string().trim().min(1).meta({ operational: true }),
      scope: z.string().trim().min(1),
    }).optional(),
  })).refine(nonempty, 'At least one project is required'),
  capacitySource: z.strictObject({
    command: z.array(z.string().min(1)).min(1).max(32),
    cwd: z.string().trim().min(1),
    cacheFile: z.string().trim().min(1),
  }).optional(),
  profiles: dictionary(z.strictObject({ provider: text, model: text, effort: z.string().trim().min(1), options: z.record(z.string(), z.unknown()).optional() }))
    .refine(nonempty, 'At least one profile is required'),
  roles: dictionary(z.strictObject({
    profile: identifier,
    language: language.optional(),
    agentLanguage: language.optional(),
    candidates: z.array(z.strictObject({ profile: identifier, provider: z.enum(['codex', 'claude', 'opencode', 'kimi']), model: z.string().trim().min(1) })).min(1).max(32).optional(),
    permissions: z.array(capabilitySchema).refine(unique, 'Permissions must be unique'),
  })).refine(nonempty, 'At least one role is required'),
  topology: z.strictObject({
    coordinator: identifier,
    observers: z.array(identifier).refine(unique, 'Observers must be unique'),
  }),
}).transform(config => ({ ...config, policy: validatePolicy({ ...defaultPolicy, ...config.policy }), projects: Object.fromEntries(Object.entries(config.projects).map(([id, project]) => [id, { ...project, policy: validatePolicy({ ...defaultPolicy, ...config.policy, ...project.policy }) }])) }));

export type Capability = z.infer<typeof capabilitySchema>;
export type FactoryConfig = z.infer<typeof configSchema>;

function reference<T>(items: Record<string, T>, key: string, label: string): T {
  if (!Object.hasOwn(items, key)) throw new VerbRefusal(`Unknown ${label}: ${key}`);
  return items[key];
}

/** Parse trusted factory configuration and reject invalid topology before command execution. */
export function parseConfig(input: unknown, baseDirectory = process.cwd()): FactoryConfig {
  const config = configSchema.parse(input);
  for (const project of Object.values(config.projects)) {
    for (const rule of project.operatingRules ?? []) for (const role of rule.appliesTo) reference(config.roles, role, 'operating rule role');
    project.root = resolve(baseDirectory, project.root);
    validateContext(project);
    validateDecisionCriteria(project);
  }
  if (config.capacitySource) {
    config.capacitySource.cwd = resolve(baseDirectory, config.capacitySource.cwd);
    config.capacitySource.cacheFile = resolve(baseDirectory, config.capacitySource.cacheFile);
  }
  validateRoles(config);
  const coordinator = reference(config.roles, config.topology.coordinator, 'coordinator role');
  if (coordinator.permissions.some((tool) => ['github.decision', 'verification.run', 'work.submit', 'review.record', 'acceptance.record'].includes(tool))) {
    throw new VerbRefusal('Coordinator cannot own specialist assignments, read domain context or submit specialist evidence');
  }
  for (const observer of config.topology.observers) {
    const role = reference(config.roles, observer, 'observer role');
    if (role.permissions.some((tool) => !['capacity.snapshot'].includes(tool))) {
      throw new VerbRefusal(`Observer supports capacity only: ${observer}`);
    }
  }
  return config;
}

function validateContext(project: FactoryConfig['projects'][string]) {
  for (const [name, path] of Object.entries(project.context)) {
    let info;
    try { info = statSync(resolve(project.root, path), { throwIfNoEntry: false }); }
    catch { info = undefined; }
    const kind = name === 'directory' ? 'directory' : 'file';
    if (!info || !(kind === 'directory' ? info.isDirectory() : info.isFile())) {
      throw new VerbRefusal(`Invalid context.${name}: expected existing ${kind} at ${JSON.stringify(resolve(project.root, path))}`);
    }
  }
}

function validateDecisionCriteria(project: FactoryConfig['projects'][string]) {
  const criteria = Object.values(project.githubReadiness?.decisions ?? {}).map(policy => policy.criterion);
  if (!unique(criteria)) throw new VerbRefusal('Decision criteria must be unique');
  for (const criterion of criteria) {
    if (!project.githubReadiness!.taskDefaults?.outcomes.some(row => row.id === criterion && ['review', 'decision'].includes(row.source))) throw new VerbRefusal('Decision criterion must name a configured review or decision outcome');
  }
}

function validateRoles(config: FactoryConfig) {
  if (Object.hasOwn(config.roles, 'root')) throw new VerbRefusal('Role root was renamed; use supervisor');
  for (const role of Object.values(config.roles)) {
    reference(config.profiles, role.profile, 'profile');
    for (const candidate of role.candidates ?? []) {
      const profile = reference(config.profiles, candidate.profile, 'candidate profile');
      if (profile.provider !== candidate.provider || profile.model !== candidate.model) throw new VerbRefusal('Candidate selectors must match configured profile');
    }
  }
}
