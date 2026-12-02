import { environmentReference } from './environment-reference.js';
import { githubNumberSchema } from '../model/github-number.js';
import { taskSectionsSchema } from './task-headings.js';
import { notificationsSchema } from './notification-config.js';
import { schedulingSchema } from './schedule-config.js';
import communicationSchema from './communication.js';
import { normalizeWorkflowDurations } from './workflow-durations.js';
import { workflowSchema } from './workflow-schema.js';
import { sensorConfigSchema } from './sensor-config.js';
import { labelSchema } from './label.js';
import { ciWaitFields, defaultPolicy, policySchema, validatePolicy } from './policy.js';
import { configProblem, schemaConfigError } from './diagnostics.js';
import {
  deliveryBatchSchema,
  deliveryFreshnessSchema,
  deliveryStrategySchema,
  operationalDeliveryBatchSchema,
  operationalDeliveryStrategySchema,
} from './delivery-config.js';
import { policiesSchema } from './policy-config.js';
import { resolveConfiguredTopology, validateConfigReferences } from './validation.js';
import { executionTopologySchema } from './execution-topology/schema.js';
import { metadataBudgetSchema } from './metadata-budget.js';
import { z } from 'zod';
import { throttleSchema } from './throttle-schema.js';

export const capabilitySchema = z.enum(['github.update', 'github.decision', 'capacity.snapshot', 'verification.run', 'work.submit', 'review.record', 'acceptance.record', 'config.operational', 'task.create', 'task.edit', 'task.backlog', 'finding.write', 'task.triage', 'supervision.read', 'task.assign', 'task.release', 'task.ready', 'delivery.execute', 'capacity.reset']);
const configurationLimits = {
  defaultStaleQueuedMinutes: 60,
  operatingRuleTextLimit: 300,
  verificationTimeoutLimitMs: 1_800_000,
  defaultGithubRestReserve: 1_500,
  defaultGithubGraphqlReserve: 1_500,
  prProseLimit: 1_000,
  externalCommandArgumentLimit: 32,
};

const languageTagLimit = 64;
const language = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/).max(languageTagLimit);
const identifier = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const text = z.string().min(1);
const unique = <T>(values: T[]) => new Set(values).size === values.length;
const nonempty = <T>(values: Record<string, T>) => Object.keys(values).length > 0;
const ciSource = z.strictObject({
  repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).describe("GitHub owner/repository."),
  workflow: z.string().regex(/^[A-Za-z0-9_.-]+\.ya?ml$/).meta({ examples: ['check.yml'] }).describe("Candidate verification workflow filename."),
  requiredJobs: z.array(z.string().trim().min(1)).min(1).refine(unique, 'Required jobs must be unique').describe("Jobs required from the candidate workflow."),
});

const outcomeRows = z.array(z.strictObject({
  id: z.string().regex(/^[A-Z][A-Z0-9-]+$/).describe("Stable identifier."), meaning: z.string().trim().min(1).describe("Meaning of this outcome."),
  source: z.enum(['ci', 'review', 'decision', 'result']).describe("Evidence or value source."), next: z.string().trim().min(1).describe("Next action for an unsatisfied outcome."), requiredForDelivery: z.boolean().default(true).describe("Whether this outcome must pass before delivery."),
})).min(1).refine(rows => unique(rows.map(row => row.id)), 'Outcome IDs must be unique')
  .refine(rows => rows.some(row => row.requiredForDelivery), 'At least one delivery criterion required');

const stalledActionLimit = 180;
const stalledAdviceRule = z.strictObject({
  level: z.int().positive().describe('Higher levels take precedence; ties use configuration order.'),
  metric: z.enum(['ageHours', 'ownReturns', 'externalReturns']),
  at: z.number().positive().describe('Inclusive threshold; age is hours since assignment or latest triage.'),
  action: z.string().trim().min(1).max(stalledActionLimit).regex(/^[^\r\n]+$/, 'Use one short action sentence.'),
}).refine(value => value.metric === 'ageHours' || Number.isSafeInteger(value.at), 'Return thresholds must be positive safe integers.');

export const stalledAdviceSchema = z.strictObject({
  enabled: z.boolean().default(true),
  rules: z.array(stalledAdviceRule).default([]).refine(values => new Set(values.map(value => `${value.metric}:${value.at}`)).size === values.length,
    'Duplicate metric/threshold rules are ambiguous; keep one action per threshold.'),
});

const stalledDefaults = {
  defaultOwnReturns: 3,
  defaultExternalReturns: 3,
  defaultStalledHours: 6,
};

export const stalledThresholds = z.strictObject({
  ownReturns: z.int().positive().default(stalledDefaults.defaultOwnReturns).meta({ operational: true }),
  externalReturns: z.int().positive().default(stalledDefaults.defaultExternalReturns).meta({ operational: true }),
  afterHours: z.number().positive().default(stalledDefaults.defaultStalledHours).meta({ operational: true }),
  advice: stalledAdviceSchema.optional().describe('Optional concise advice augmentation; disabled leaves base stalled detection intact.'),
});
const contractDeliverySchema = z.strictObject({ strategy: deliveryStrategySchema.optional(), freshness: deliveryFreshnessSchema, batch: deliveryBatchSchema.optional() });
const deliveryQueue = {
  defaultQueueGitTimeoutMs: 30_000,
  defaultQueueCiPollIntervalMs: 60_000,
  defaultQueueCiWaitTimeoutMs: 1_800_000,
};

const deliverySchema = z.strictObject({ carryCiAcrossCleanBaseMerge: z.boolean().optional().describe('For declarative head-contains-base delivery, reuse exact prior candidate CI after a proven disjoint base-only merge.'), strategy: operationalDeliveryStrategySchema.optional(), freshness: deliveryFreshnessSchema, batch: operationalDeliveryBatchSchema.prefault({}), queue: z.strictObject({
      stateDirectory: text.default('.state/delivery-queue').describe("Durable queue state directory, relative to project root."), gitTimeoutMs: z.int().positive().default(deliveryQueue.defaultQueueGitTimeoutMs).describe("Git subprocess timeout in milliseconds."),
      ciPollIntervalMs: z.int().positive().default(deliveryQueue.defaultQueueCiPollIntervalMs).describe("Queue CI observation interval in milliseconds."), ciWaitTimeoutMs: z.int().positive().default(deliveryQueue.defaultQueueCiWaitTimeoutMs).describe("Read-only CI wait deadline in milliseconds."),
      commitAuthorName: z.string().trim().min(1).regex(/^[^\r\n<>]+$/).default('Project 24-7 factory').describe("Author name for factory-generated commits."),
      commitAuthorEmail: z.email().default('factory@i247.invalid').describe("Author email for factory-generated commits."),
    }).prefault({}).describe("Durable queue preparation and polling settings.") }).prefault({}).describe('Merge queue freshness, batch and operational settings.');

const managedState = {
  managedStateFileLimit: 100_000,
  defaultManagedStateFiles: 10_000,
  managedStateByteLimit: 1_073_741_824,
  defaultManagedStateBytes: 67_108_864,
  defaultManagedAreaBytes: 16_777_216,
  managedHandoverLimit: 1_024,
  defaultManagedHandovers: 128,
};

const roleLimits = {
  agentAliasLimit: 32,
  roleContextPathLimit: 1_024,
  roleContextSectionLimit: 120,
  roleContextReasonLimit: 200,
  roleContextEntryLimit: 32,
  roleCandidateLimit: 32,
};

const factRetention = z.strictObject({
  cleanupAt: z.int().positive().describe('Minimum number of aged, acknowledged host facts before sweeping an unassigned run.'),
  acknowledgedAgeMs: z.int().positive().describe('Keep an acknowledged host fact for at least this many milliseconds.'),
}).describe('Opt-in cleanup of eligible T3 management facts after a completed role pass.');

export const configSchema = z.strictObject({
  version: z.literal(1).describe('Configuration format version.'),
  harnessSmoke: z.array(z.strictObject({ project: identifier.describe("Configured project ID."), config: text.describe("Configuration file path."), issue: githubNumberSchema.describe("Existing GitHub issue number."), pr: githubNumberSchema.describe("Existing pull request number.") })).min(1).optional().describe("Known read-only selectors for runtime verification."),
  t3: z.strictObject({
    environmentId: z.union([z.string().trim().min(1).regex(/^[A-Za-z0-9-]+$/), environmentReference]).describe("Linked T3 environment ID."),
    management: z.strictObject({
      ref: z.string().regex(/^[a-z][a-z0-9-]*$/).describe("Installed management workflow name."),
      exclusiveAssignmentAuthority: z.boolean().optional().describe("Assert that only this management workflow assigns work in the repository. Leave unset when other writers may have active assignments."),
      reworkLimit: z.union([z.int().nonnegative(), z.literal("infinite")]).optional().describe("Maximum task rework attempts after the initial candidate, or infinite. Defaults to 5."),
      intervals: z.strictObject({
        supervisorWaitMs: z.int().positive().describe("Maximum T3 wait before the next supervisor pass in milliseconds."),
        coordinatorWaitMs: z.int().positive().describe("Maximum T3 wait before the next coordinator pass in milliseconds."),
      }).optional().describe("Enable continuous role passes with independent waits."),
      periodicRoles: z.record(identifier, z.strictObject({
        interval: z.string().regex(/^[1-9][0-9]{0,7}[smhd]$/).describe("Positive interval with unit s, m, h or d, such as 15m."),
        prompt: text.optional().describe("Instructions for this role’s periodic pass."),
        reportTo: identifier.optional().describe("Management role that receives the pass report."),
      })).optional().describe("Periodic management passes keyed by configured role ID."),
      contextBudget: z.strictObject({
        workTokens: z.int().positive().describe("Estimated token budget for a continuous role pass."),
        reserveTokens: z.int().positive().describe("Tokens to leave for a final turn and handover."),
        freshMs: z.int().positive().describe("Maximum age in milliseconds of actionable provider token usage."),
      }).optional().describe("Context budget for continuous role passes. Defaults to 16000 work tokens, 8000 reserve tokens and 60000 milliseconds."),
      params: z.strictObject({
        project: z.union([text, environmentReference]).describe("T3 project selector."),
        issue: githubNumberSchema.optional().describe("Owner-selected issue for the management run."),
        taskBase: text.optional().describe("Published branch for task worktrees and pull requests; defaults to the GitHub default branch."),
      }),
    }).optional(),
  }).optional().describe("T3 installation identity and management workflow."),
  id: identifier.describe("Identity for attribution, authorization and persistence in this installation."),
  state: z.strictObject({
    directory: text.default('.i247').describe("Managed installation directory, relative to the primary root or absolute."),
    maxFiles: z.int().positive().max(managedState.managedStateFileLimit).default(managedState.defaultManagedStateFiles),
    maxBytes: z.int().positive().max(managedState.managedStateByteLimit).default(managedState.defaultManagedStateBytes),
    maxAreaBytes: z.int().positive().max(managedState.managedStateByteLimit).default(managedState.defaultManagedAreaBytes),
    maxHandovers: z.int().positive().max(managedState.managedHandoverLimit).default(managedState.defaultManagedHandovers),
    factRetention: factRetention.optional(),
  }).prefault({}),

    root: text.describe('Project checkout root, relative to the configuration file.'),
    operational: z.discriminatedUnion('driver', [
      z.strictObject({ driver: z.literal('file').describe("Operational store implementation."), path: text.describe("Local overlay file outside git or under ignored .state/.") }),
      z.strictObject({ driver: z.literal('github-variables').describe("Operational store implementation.") }),
    ]).optional().describe("Selected operational value store."),
    ci: z.strictObject({
      ...ciWaitFields,
      runners: z.int().positive().default(1).meta({ operational: true, description: 'Available CI runner count.' }),
      precedence: z.enum(['always', 'cancel-when-saturated', 'never']).default('always').meta({ operational: true, description: 'When priority CI may displace queued ordinary runs.' }),
      staleQueuedMinutes: z.int().positive().default(configurationLimits.defaultStaleQueuedMinutes).describe('Ignore queued runs without jobs older than this many minutes when counting CI occupancy.'),
      localCheck: z.enum(['full', 'quick']).default('full').describe('Local verification gate; CI always runs the full check.'),
    }).refine(ci => ci.waitInitialMs <= ci.waitMaxMs, {
      path: ['waitInitialMs'], message: 'CI initial interval must not exceed maximum',
    }).prefault({}),
    scheduling: schedulingSchema.optional(),
    notifications: notificationsSchema.optional(),
    sensors: z.record(identifier, sensorConfigSchema).optional().describe('Sensor registry overrides and command plugins.'),
    workflow: workflowSchema.optional(),
    tasks: z.strictObject({ driver: z.enum(['native', 'labels']).default('native').describe('Task metadata implementation.'), types: z.array(text).min(1).default(['Task', 'Feature', 'Bug', 'Epic']).describe('Issue type names for the labels driver.'), maxActive: z.int().positive().optional().meta({ operational: true }), stall: stalledThresholds.prefault({}) }).prefault({}).describe('Task driver, labels type names, active implementer ceiling and stall thresholds.'),
    policies: policiesSchema.optional(),
    decisions: text.default('docs/adr').describe("Independent decision policies or architecture decision directory."),
    policy: policySchema.partial().prefault({}).meta({ default: defaultPolicy }).describe("Operating policy overrides; omitted values inherit defaults."),

    priorities: z.array(z.union([identifier, z.strictObject({ name: identifier.describe("Display name."), option: text.optional().describe("Native GitHub priority option."), rank: z.number().optional().describe("Priority rank; higher ranks go first."),
      urgentMessages: z.boolean().optional().describe("Allow steer for messages assigning, unblocking or reporting on tasks of this priority."),
      blocksOtherDeliveries: z.boolean().optional().describe("Block ordinary delivery while this priority remains open."), ciPrecedence: z.boolean().optional().describe("Allow this priority to displace ordinary queued CI."), useCapacityReserve: z.boolean().optional().describe("Permit assignment below advisory GitHub reserves."),
    })])).min(1).refine(values => unique(values.map(value => typeof value === 'string' ? value : value.name)), 'Priorities must be unique')
      .default([{ name: 'critical', rank: 100, urgentMessages: true, blocksOtherDeliveries: true, ciPrecedence: true, useCapacityReserve: true },
        { name: 'high', rank: 80 }, { name: 'medium', rank: 50 }, { name: 'low', rank: 20 }]).describe("Priority ranks and delivery/CI privileges."),
    findingClasses: z.array(identifier).min(1).refine(unique, 'Finding classes must be unique').default(['race', 'stall', 'status-lie', 'contract', 'env', 'process', 'safety']).describe("Allowed factory finding classes."),
    operatingRules: z.array(z.strictObject({
      id: identifier.describe("Stable identifier."), text: z.string().trim().min(1).max(configurationLimits.operatingRuleTextLimit).describe("Owner-approved rule text."),
      appliesTo: z.array(identifier).min(1).refine(unique, 'Rule roles must be unique').describe("Roles governed by the rule."),
      until: z.string().regex(/^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#[1-9][0-9]*$/).nullable().describe("Issue reference ending the temporary rule, or null."),
      source: z.string().trim().min(1).describe("Evidence or value source."),
    })).refine(rows => unique(rows.map(row => row.id)), 'Rule IDs must be unique').optional().describe("Bounded owner-approved operating rules."),
    language: language.default('en').describe("Artifact language code."),
    communication: communicationSchema.prefault({}).describe('Message intent names.'),
    context: z.record(identifier, text).describe("Context documents, keyed by purpose."),
    verification: z.record(identifier, z.strictObject({
      target: identifier.describe("Allowed repository Make target."),
      timeoutMs: z.int().min(1).max(configurationLimits.verificationTimeoutLimitMs).describe("Verification timeout in milliseconds."),
    })).optional().describe("Allowed verification commands, keyed by check name."),
    capacity: z.strictObject({ github: z.strictObject({ reserve: z.int().nonnegative().default(configurationLimits.defaultGithubRestReserve).meta({ operational: true }).describe("REST core reserve for ordinary assignment."), graphqlReserve: z.int().nonnegative().default(configurationLimits.defaultGithubGraphqlReserve).meta({ operational: true }).describe("Independent GraphQL primary-point reserve.") }).prefault({}).describe("GitHub capacity policy."), throttle: throttleSchema.optional().describe("Optional quota admission and recovery policy.") }).prefault({}).describe("GitHub reserves and optional throttle policy."),
    delivery: deliverySchema,
    githubReadiness: z.strictObject({
      taskSections: taskSectionsSchema.optional(),
      trustedApprovers: z.array(z.string().regex(/^[A-Za-z0-9-]+$/)).min(1).optional().describe("GitHub logins trusted to apply READY after the latest issue edit."),
      testFixture: z.boolean().default(false).describe("Isolated fixture permission boundary; never enable for live work."),
      repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).describe("GitHub owner/repository."),
      metadataBudgetBytes: metadataBudgetSchema,
      progressLimitMs: z.int().positive().optional().describe("Age bound for reported progress in milliseconds."),
      prBody: z.strictObject({ summaryLimit: z.int().positive().max(configurationLimits.prProseLimit), notesLimit: z.int().positive().max(configurationLimits.prProseLimit) }).optional().describe("PR prose character limits (defaults: summary 600, notes 400)."),
      bodyWriter: z.string().regex(/^[A-Za-z0-9-]+$/).describe("GitHub login authorized to publish managed bodies."),
      issueStateLabels: z.strictObject({ 'in-progress': z.strictObject({ name: labelSchema.describe("Display name."), color: z.string().regex(/^[a-fA-F0-9]{6}$/).describe("Six-digit hexadecimal label color.") }).describe("Issue label synchronized from active primary ownership.").optional() }).optional().describe("Managed issue state labels."),
      stateLabels: z.record(z.enum(['in-progress', 'in-review', 'changes-requested', 'in-acceptance', 'ready-to-deliver', 'needs-update']),
        z.strictObject({ name: labelSchema.describe("Display name."), color: z.string().regex(/^[a-fA-F0-9]{6}$/).describe("Six-digit hexadecimal label color.") })).refine(labels => unique(Object.values(labels).map(label => label.name)), 'State label names must be unique').optional().describe("Managed PR state labels."),
      requiredChecks: z.array(text).min(1).refine(unique, 'Check names must be unique').describe("Exact-head CI check names required for delivery."),
      ciSource: ciSource.optional().describe("Candidate workflow identity contract."),
      allowSharedDecisionAgent: z.boolean().optional().describe("Allow one agent to record several decision purposes on the same candidate (default true)."),
      decisionRoles: z.strictObject({ review: z.array(identifier).min(1).describe("Independent code-review roles."), acceptance: z.array(identifier).min(1).describe("Independent product-acceptance roles.") }).optional().describe("Legacy independent decision role groups."),
      decisions: z.record(identifier, z.strictObject({
        roles: z.array(identifier).min(1).refine(unique, 'Decision roles must be unique').describe("Role permissions and profiles, keyed by role ID."),
        carryOverOnBaseMerge: z.boolean().default(true).optional().describe("Allow evidence carry-over across proven clean base merges."),
        criterion: z.string().regex(/^[A-Z][A-Z0-9-]+$/).describe("Outcome ID governed by this decision."),
        marker: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/).default('Review').describe("Decision comment prefix."),
        verdicts: z.strictObject({ positive: identifier.describe("Passing decision word."), negative: identifier.describe("Failing decision word.") }).refine(v => v.positive !== v.negative, 'Decision verdicts must differ').default({ positive: 'approve', negative: 'changes' }).describe("Positive and negative decision words."),
        required: z.enum(['all', 'any']).default('any').describe("Whether all or any assigned decisions must pass."), kind: z.enum(['agent', 'human']).default('agent').describe("Agent or reserved human decision kind."),
        guidance: z.enum(['code-review', 'product']).default('code-review').describe("Role decision guidance."), humanHandoff: z.boolean().default(false).describe("Require a For a human section in acceptance notes."),
      })).optional().describe("Independent decision policies or architecture decision directory."),
      taskDefaults: z.strictObject({ scopeLabel: text.describe("Task scope label."), outcomes: outcomeRows.describe("Shared exact-revision delivery outcome rows.") }).optional().describe("Shared issue outcomes and scope label."),
      localCheck: z.enum(['full', 'quick']).optional().describe("Inherited project local verification mode."),
      delivery: contractDeliverySchema.optional().describe('Inherited delivery strategy.'),
    }).refine(value => !value.ciSource || value.ciSource.repository === value.repository, 'Readiness CI repository must match').optional().describe("GitHub publication and delivery contract."),
    supervision: z.strictObject({
      featureFreeze: z.boolean().optional().meta({ operational: true }).describe("Owner-approved freeze on new feature tickets; absent means unknown."),
    }).optional().describe("Supervisor briefing policy; guidance only, not assignment admission."),
    supervisor: z.strictObject({ threadId: z.string().trim().min(1).optional().meta({ operational: true }).describe("Optional deliberate thread pin; absent means registered installation binding.") }).optional().describe("Supervisor communication channel."),
    deliveryAuthority: z.strictObject({
      kind: z.literal('delegated-product-owner').describe("Agent or reserved human decision kind."),
      threadId: z.string().trim().min(1).optional().meta({ operational: true }).describe("Optional deliberate thread pin; absent means registered installation binding."),
      scope: z.string().trim().min(1).describe("Delegated authority scope."),
    }).optional().describe("Delegated owner authority for delivery."),
  capacitySource: z.strictObject({
    command: z.array(z.string().min(1)).min(1).max(configurationLimits.externalCommandArgumentLimit).describe("External observer executable and arguments."),
    cwd: z.string().trim().min(1).describe("External observer working directory."),
    cacheFile: z.string().trim().min(1).describe("Capacity cache file path."),
  }).optional().describe("Optional external capacity observer."),
  profiles: z.record(identifier, z.strictObject({ provider: text.describe("Configured provider identifier."), model: text.describe("Exact configured model identifier."), effort: z.string().trim().min(1).optional().describe("Optional explicit reasoning effort."), options: z.record(z.string(), z.unknown()).optional().describe("Provider options passed through unchanged.") }))
    .refine(nonempty, 'At least one profile is required').describe("Provider/model/effort definitions, keyed by profile ID."),
  roles: z.record(identifier, z.strictObject({
    profile: identifier.describe("Configured profile ID."),
    language: language.optional(),
    agentLanguage: language.optional(),
    human: z.enum(['none', 'inform', 'ask']).optional().describe("Human contact: none (default) forbids contact; inform permits notifications without waiting; ask permits questions and waiting."),
    alias: z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/).max(roleLimits.agentAliasLimit).optional().describe('Short agent name prefix; defaults to the role ID.'),
    context: z.array(z.strictObject({
      path: z.string().trim().min(1).max(roleLimits.roleContextPathLimit).describe("File relative to each project root."),
      section: z.string().trim().min(1).max(roleLimits.roleContextSectionLimit).optional().describe("Section to read within the file."),
      why: z.string().trim().min(1).max(roleLimits.roleContextReasonLimit).describe("Short reason this role should read the file or section."),
    })).max(roleLimits.roleContextEntryLimit).optional().describe("Additional context in explicit reading order; shared project context comes first."),
    candidates: z.array(identifier).min(1).max(roleLimits.roleCandidateLimit).optional().describe("Ordered configured profile IDs selected by observed quota."),
    observationIntervalMs: z.int().positive().optional().describe("Milliseconds between this role’s continuous observation passes."),
    sensors: z.array(identifier).optional().describe("Sensor IDs selected for this role in workflow observations."),
    permissions: z.array(capabilitySchema).refine(unique, 'Permissions must be unique').describe("Capabilities granted to this role."),
  })).refine(nonempty, 'At least one role is required').describe("Role permissions and profiles, keyed by role ID."),
  topology: executionTopologySchema.partial({ actors: true }).optional(),
}).transform(config => {
  if (Object.hasOwn(config.roles, 'root')) configProblem('roles.root', 'Role root was renamed; use supervisor', 'The supervisor role name', 'supervisor');
  return { ...config, policy: validatePolicy({ ...defaultPolicy, ...config.policy }),
  topology: configuredWorkflowTopology(config),
  githubReadiness: config.githubReadiness ? { ...config.githubReadiness, localCheck: config.ci.localCheck,
    delivery: { freshness: config.delivery.freshness, batch: config.delivery.batch } as z.infer<typeof contractDeliverySchema> } : undefined };
});

function configuredWorkflowTopology(config: { roles: Record<string, { permissions: readonly string[] }>; workflow?: z.infer<typeof workflowSchema>; topology?: Partial<z.infer<typeof executionTopologySchema>> & Pick<z.infer<typeof executionTopologySchema>, 'entrypoint'>; t3?: { management?: unknown } }) {
  const management = config.workflow?.management;
  if (management && !Object.hasOwn(config.roles, management.entrypoint)) {
    configProblem('workflow.management.entrypoint', 'Unknown management role', 'Use a configured role', Object.keys(config.roles));
  }
  const topology = management ? { entrypoint: management.entrypoint } : config.topology;
  if (!topology) configProblem('topology', 'Execution topology is missing', 'Configure workflow.management or a legacy topology', { entrypoint: 'supervisor' });
  return resolveConfiguredTopology(config.roles, topology, Boolean(management || config.t3?.management), management ? config.workflow?.entry?.roles[0] : undefined);
}

export type Capability = z.infer<typeof capabilitySchema>;
export type FactoryConfig = z.infer<typeof configSchema>;

/** Parse trusted factory configuration and reject invalid topology before command execution. */
export function parseConfig(input: unknown, baseDirectory = process.cwd()): FactoryConfig {
  if (input && typeof input === 'object' && Object.hasOwn(input, 'handover')) {
    configProblem('handover', 'Remove the obsolete top-level handover key from the configuration file', 'Local installation state under state.directory', {});
  }
  const parsed = configSchema.safeParse(normalizeWorkflowDurations(input));
  if (!parsed.success) throw schemaConfigError(parsed.error, configSchema, input);
  const config = parsed.data;
  validateConfigReferences(config, baseDirectory);
  return config;
}
