import { sensorConfigSchema } from '../sensors/sensor-config.js';
import { labelSchema } from './label.js';
import { defaultPolicy, policySchema, validatePolicy } from './policy.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { metadataBudgetSchema } from './metadata-budget.js';
import { resolve } from 'node:path';
import { statSync } from 'node:fs';
import { z } from 'zod';
import { throttleSchema } from '../throttle/throttle-schema.js';

export const capabilitySchema = z.enum(['github.update', 'github.decision', 'capacity.snapshot', 'verification.run', 'work.submit', 'review.record', 'acceptance.record', 'config.operational', 'task.create', 'task.edit', 'task.backlog', 'finding.write', 'task.triage', 'supervision.read']);
const language = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).max(64);
const identifier = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const text = z.string().min(1);
const dictionary = <T extends z.ZodType>(schema: T) => z.record(identifier, schema);
const unique = <T>(values: T[]) => new Set(values).size === values.length;
const nonempty = <T>(values: Record<string, T>) => Object.keys(values).length > 0;
const ciSource = z.strictObject({
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).describe("GitHub owner/repository."),
  workflow: z.string().regex(/^[A-Za-z0-9_.-]+\.ya?ml$/).describe("Candidate verification workflow filename."),
  requiredJobs: z.array(z.string().trim().min(1)).min(1).refine(unique, 'Required jobs must be unique').describe("Jobs required from the candidate workflow."),
});

const outcomeRows = z.array(z.strictObject({
  id: z.string().regex(/^[A-Z][A-Z0-9-]+$/).describe("Stable identifier."), meaning: z.string().trim().min(1).describe("Meaning of this outcome."),
  source: z.enum(['ci', 'review', 'decision', 'result']).describe("Evidence or value source."), next: z.string().trim().min(1).describe("Next action for an unsatisfied outcome."), requiredForDelivery: z.boolean().default(true).describe("Whether this outcome must pass before delivery."),
})).min(1).refine(rows => unique(rows.map(row => row.id)), 'Outcome IDs must be unique')
  .refine(rows => rows.some(row => row.requiredForDelivery), 'At least one delivery criterion required');

export const sinkingThresholds = z.strictObject({
  ownReturns: z.number().int().positive().default(3),
  externalReturns: z.number().int().positive().default(3),
  ageHours: z.number().positive().finite().default(6),
});
export const configSchema = z.strictObject({
  version: z.literal(1).describe('Configuration format version.'),
  policy: policySchema.partial().prefault({}).meta({ default: defaultPolicy }).describe("Operating policy overrides; omitted values inherit defaults."),
  harnessSmoke: z.array(z.strictObject({ project: identifier.describe("Configured project ID."), config: text.describe("Configuration file path."), issue: z.number().int().positive().describe("Existing GitHub issue number."), pr: z.number().int().positive().describe("Existing pull request number.") })).min(1).optional().describe("Known read-only selectors for runtime verification."),
  t3: z.strictObject({ environmentId: z.string().trim().min(1).regex(/^[A-Za-z0-9-]+$/).describe("Linked T3 environment ID.") }).optional().describe("T3 installation identity."),
  projects: dictionary(z.strictObject({
    root: text.describe('Project checkout root, relative to the configuration file.'),
    operational: z.discriminatedUnion('driver', [
      z.strictObject({ driver: z.literal('file').describe("Operational store implementation."), path: text.describe("Local overlay file outside git or under ignored .state/.") }),
      z.strictObject({ driver: z.literal('github-variables').describe("Operational store implementation.") }),
    ]).optional().describe("Selected operational value store."),
    handover: z.strictObject({ driver: z.literal('github'), issue: z.number().int().positive().describe("Dedicated handover issue number in the project repository.") }).optional().describe("Visible role handover store; provision one issue per project."),
    ci: z.strictObject({
      runners: z.number().int().positive().default(1).meta({ operational: true, description: 'Available CI runner count.' }),
      precedence: z.enum(['always', 'cancel-when-saturated', 'never']).default('always').meta({ operational: true, description: 'When priority CI may displace queued ordinary runs.' }),
      staleQueuedMinutes: z.number().int().positive().default(60).describe('Ignore queued runs without jobs older than this many minutes when counting CI occupancy.'),
      localCheck: z.enum(['full', 'quick']).default('full').describe('Local verification gate; CI always runs the full check.'),
    }).prefault({}),
    sensors: dictionary(sensorConfigSchema).optional().describe('Sensor registry overrides and command plugins.'),
    sinking: sinkingThresholds.optional().describe('Task return and age thresholds; defaults to 3 own returns, 3 external returns and 6 hours.'),
    decisions: text.default('docs/adr').describe("Independent decision policies or architecture decision directory."),
    policy: policySchema.partial().prefault({}).meta({ default: defaultPolicy }).describe("Operating policy overrides; omitted values inherit defaults."),

    priorities: z.array(z.union([identifier, z.strictObject({ name: identifier.describe("Display name."), option: text.optional().describe("Native GitHub priority option."), rank: z.number().finite().optional().describe("Priority rank; higher ranks go first."),
      urgentMessages: z.boolean().optional().describe("Allow steer for messages assigning, unblocking or reporting on tasks of this priority."),
      blocksOtherDeliveries: z.boolean().optional().describe("Block ordinary delivery while this priority remains open."), ciPrecedence: z.boolean().optional().describe("Allow this priority to displace ordinary queued CI."), useCapacityReserve: z.boolean().optional().describe("Permit assignment below advisory GitHub reserves."),
    })])).min(1).refine(values => unique(values.map(value => typeof value === 'string' ? value : value.name)), 'Priorities must be unique')
      .default([{ name: 'critical', rank: 100, urgentMessages: true, blocksOtherDeliveries: true, ciPrecedence: true, useCapacityReserve: true },
        { name: 'high', rank: 80 }, { name: 'medium', rank: 50 }, { name: 'low', rank: 20 }]).describe("Priority ranks and delivery/CI privileges."),
    findingClasses: z.array(identifier).min(1).refine(unique, 'Finding classes must be unique').default(['race', 'stall', 'status-lie', 'contract', 'env', 'process', 'safety']).describe("Allowed factory finding classes."),
    operatingRules: z.array(z.strictObject({
      id: identifier.describe("Stable identifier."), text: z.string().trim().min(1).max(300).describe("Owner-approved rule text."),
      appliesTo: z.array(identifier).min(1).refine(unique, 'Rule roles must be unique').describe("Roles governed by the rule."),
      until: z.string().regex(/^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#[1-9][0-9]*$/).nullable().describe("Issue reference ending the temporary rule, or null."),
      source: z.string().trim().min(1).describe("Evidence or value source."),
    })).refine(rows => unique(rows.map(row => row.id)), 'Rule IDs must be unique').optional().describe("Bounded owner-approved operating rules."),
    language: language.default('en').describe("Artifact language code."),
    context: dictionary(text).describe("Context documents, keyed by purpose."),
    verification: dictionary(z.strictObject({
      target: identifier.describe("Allowed repository Make target."),
      timeoutMs: z.number().int().min(1).max(1200000).describe("Verification timeout in milliseconds."),
    })).optional().describe("Allowed verification commands, keyed by check name."),
    capacity: z.strictObject({ github: z.strictObject({ reserve: z.number().int().nonnegative().default(1500).describe("REST core reserve for ordinary assignment."), graphqlReserve: z.number().int().nonnegative().default(1500).describe("Independent GraphQL primary-point reserve.") }).prefault({}).describe("GitHub capacity policy."), throttle: throttleSchema.optional().describe("Optional quota admission and recovery policy.") }).prefault({}).describe("GitHub reserves and optional throttle policy."),
    delivery: z.strictObject({ freshness: z.enum(['merge-result', 'head-contains-base']).default('merge-result') }).optional().describe("Delivery freshness strategy; defaults to merge-result."),
    deliveryQueue: z.strictObject({
      stateDirectory: text.default('.state/delivery-queue').describe("Durable queue state directory, relative to project root."), gitTimeoutMs: z.number().int().positive().default(30000).describe("Git subprocess timeout in milliseconds."),
      ciPollIntervalMs: z.number().int().positive().default(60000).describe("Queue CI observation interval in milliseconds."), ciWaitTimeoutMs: z.number().int().positive().default(1800000).describe("Read-only CI wait deadline in milliseconds."),
      commitAuthorName: z.string().trim().min(1).regex(/^[^\r\n<>]+$/).default('Project 24-7 factory').describe("Author name for factory-generated commits."),
      commitAuthorEmail: z.email().default('factory@i247.invalid').describe("Author email for factory-generated commits."),
    }).prefault({}).describe("Durable queue preparation and polling settings."),
    t3ProjectId: text.optional().describe("Project ID in T3."),
    githubReadiness: z.strictObject({
      testFixture: z.boolean().default(false).describe("Isolated fixture permission boundary; never enable for live work."),
      repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).describe("GitHub owner/repository."),
      metadataBudgetBytes: metadataBudgetSchema,
      progressLimitMs: z.number().int().positive().optional().describe("Age bound for reported progress in milliseconds."),
      prBody: z.strictObject({ summaryLimit: z.number().int().positive().max(1000), notesLimit: z.number().int().positive().max(1000) }).optional().describe("PR prose character limits (defaults: summary 600, notes 400)."),
      bodyWriter: z.string().regex(/^[A-Za-z0-9-]+$/).describe("GitHub login authorized to publish managed bodies."),
      issueStateLabels: z.strictObject({ 'in-progress': z.strictObject({ name: labelSchema.describe("Display name."), color: z.string().regex(/^[a-fA-F0-9]{6}$/).describe("Six-digit hexadecimal label color.") }).describe("Issue label synchronized from active primary ownership.") }).optional().describe("Managed issue state labels."),
      stateLabels: z.record(z.enum(['in-progress', 'in-review', 'changes-requested', 'in-acceptance', 'ready-to-deliver', 'needs-update']),
        z.strictObject({ name: labelSchema.describe("Display name."), color: z.string().regex(/^[a-fA-F0-9]{6}$/).describe("Six-digit hexadecimal label color.") })).refine(labels => unique(Object.values(labels).map(label => label.name)), 'State label names must be unique').optional().describe("Managed PR state labels."),
      requiredChecks: z.array(text).min(1).refine(unique, 'Check names must be unique').describe("Exact-head CI check names required for delivery."),
      ciSource: ciSource.optional().describe("Candidate workflow identity contract."),
      decisionRoles: z.strictObject({ review: z.array(identifier).min(1).describe("Independent code-review roles."), acceptance: z.array(identifier).min(1).describe("Independent product-acceptance roles.") }).optional().describe("Legacy independent decision role groups."),
      decisions: dictionary(z.strictObject({
        roles: z.array(identifier).min(1).refine(unique, 'Decision roles must be unique').describe("Role permissions and profiles, keyed by role ID."),
        carryOverOnBaseMerge: z.boolean().default(true).optional().describe("Allow evidence carry-over across proven clean base merges."),
        criterion: z.string().regex(/^[A-Z][A-Z0-9-]+$/).describe("Outcome ID governed by this decision."),
        marker: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/).default('Review').describe("Decision comment prefix."),
        verdicts: z.strictObject({ positive: identifier.describe("Passing decision word."), negative: identifier.describe("Failing decision word.") }).refine(v => v.positive !== v.negative, 'Decision verdicts must differ').default({ positive: 'approve', negative: 'changes' }).describe("Positive and negative decision words."),
        required: z.enum(['all', 'any']).default('any').describe("Whether all or any assigned decisions must pass."), kind: z.enum(['agent', 'human']).default('agent').describe("Agent or reserved human decision kind."),
        guidance: z.enum(['code-review', 'product']).default('code-review').describe("Role decision guidance."), humanHandoff: z.boolean().default(false).describe("Require a For a human section in acceptance notes."),
      })).refine(values => unique(Object.values(values).flatMap(v => v.roles)), 'Each decision role must select one purpose').optional().describe("Independent decision policies or architecture decision directory."),
      taskDefaults: z.strictObject({ scopeLabel: text.describe("Task scope label."), outcomes: outcomeRows.describe("Shared exact-revision delivery outcome rows.") }).optional().describe("Shared issue outcomes and scope label."),
      localCheck: z.enum(['full', 'quick']).optional().describe("Inherited project local verification mode."),
      delivery: z.strictObject({ freshness: z.enum(['merge-result', 'head-contains-base']) }).optional().describe("Inherited project delivery strategy."),
    }).refine(value => !value.ciSource || value.ciSource.repository === value.repository, 'Readiness CI repository must match').optional().describe("GitHub publication and delivery contract."),
    supervision: z.strictObject({
      maxActiveImplementers: z.number().int().positive().safe().optional().meta({ operational: true }).describe("Owner-approved active implementer ceiling; absent means unknown."),
      featureFreeze: z.boolean().optional().meta({ operational: true }).describe("Owner-approved freeze on new feature tickets; absent means unknown."),
    }).optional().describe("Supervisor briefing policy; guidance only, not assignment admission."),
    supervisor: z.strictObject({ threadId: z.string().trim().min(1).meta({ operational: true }).describe("Actual T3 thread identity.") }).optional().describe("Supervisor communication channel."),
    deliveryAuthority: z.strictObject({
      kind: z.literal('delegated-product-owner').describe("Agent or reserved human decision kind."),
      threadId: z.string().trim().min(1).meta({ operational: true }).describe("Actual T3 thread identity."),
      scope: z.string().trim().min(1).describe("Delegated authority scope."),
    }).optional().describe("Delegated owner authority for delivery."),
  }).transform(project => ({ ...project, githubReadiness: project.githubReadiness ? { ...project.githubReadiness, localCheck: project.ci.localCheck, delivery: project.delivery ?? { freshness: 'merge-result' as const } } : undefined }))).refine(nonempty, 'At least one project is required'),
  capacitySource: z.strictObject({
    command: z.array(z.string().min(1)).min(1).max(32).describe("External observer executable and arguments."),
    cwd: z.string().trim().min(1).describe("External observer working directory."),
    cacheFile: z.string().trim().min(1).describe("Capacity cache file path."),
  }).optional().describe("Optional external capacity observer."),
  profiles: dictionary(z.strictObject({ provider: text.describe("Configured provider identifier."), model: text.describe("Exact configured model identifier."), effort: z.string().trim().min(1).describe("Explicit reasoning effort."), options: z.record(z.string(), z.unknown()).optional().describe("Provider options passed through unchanged.") }))
    .refine(nonempty, 'At least one profile is required').describe("Provider/model/effort definitions, keyed by profile ID."),
  roles: dictionary(z.strictObject({
    profile: identifier.describe("Configured profile ID."),
    language: language.optional(),
    agentLanguage: language.optional(),
    candidates: z.array(z.strictObject({ profile: identifier.describe("Configured profile ID."), provider: z.enum(['codex', 'claude', 'opencode', 'kimi']).describe("Configured provider identifier."), model: z.string().trim().min(1).describe("Exact configured model identifier.") })).min(1).max(32).optional().describe("Ordered advisory role candidates."),
    permissions: z.array(capabilitySchema).refine(unique, 'Permissions must be unique').describe("Capabilities granted to this role."),
  })).refine(nonempty, 'At least one role is required').describe("Role permissions and profiles, keyed by role ID."),
  topology: z.strictObject({
    coordinator: identifier.describe("Configured coordinating role."),
    observers: z.array(identifier).refine(unique, 'Observers must be unique').describe("Read-only observing roles."),
  }).describe("Coordinator and observer role names."),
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
