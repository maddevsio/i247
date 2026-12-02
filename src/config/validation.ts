import { effectiveUnits, checkConsistency } from './policy-resolve.js';
import { validateWorkflow } from './workflow-validation.js';
import { resolve } from 'node:path';
import { statSync } from 'node:fs';
import type { FactoryConfig } from './config.js';
import { ConfigValidationError, configProblem, schemaConfigError } from './diagnostics.js';
import { scheduleDeclarationsSchema } from './schedule-config.js';
import { validateExecutionTopology } from './execution-topology/validate.js';
import type { ExecutionTopologyConfig } from './execution-topology/schema.js';

type Project = FactoryConfig;

/** Validate the single canonical actor graph and its explicit selectors. */
export function resolveExecutionTopology(roles: Record<string, unknown>, topology: ExecutionTopologyConfig) {
  const result = validateExecutionTopology({ configuredRoles: Object.keys(roles), ...topology });
  if (!result.valid) throw new ConfigValidationError(result.diagnostics.map(row => ({
    path: `topology.${row.path}`, problem: row.problem, expected: row.correction,
    example: 'Correct the referenced role placement or selection',
  })));
  return { ...result.graph };
}

/** Render the legacy routing view for workflow installations that omit manual placement. */
export function resolveConfiguredTopology(roles: Record<string, { permissions: readonly string[] }>, topology: Omit<ExecutionTopologyConfig, 'actors'> & { actors?: ExecutionTopologyConfig['actors'] }, managed: boolean, assignmentRole?: string) {
  if (topology.actors) return resolveExecutionTopology(roles, { ...topology, actors: topology.actors });
  if (!managed) configProblem('topology.actors', 'Legacy execution requires explicit actor placement', 'One placement per configured role', {});
  const coordinator = assignmentRole && Object.hasOwn(roles, assignmentRole) ? assignmentRole : Object.keys(roles).find(role => roles[role].permissions.includes('task.assign'));
  const specialists = ['work.submit', 'review.record', 'acceptance.record'];
  const actors = Object.fromEntries(Object.entries(roles).map(([id, role]) => [
    id, coordinator && id !== coordinator && id !== topology.entrypoint && role.permissions.some(permission => specialists.includes(permission))
      ? { placement: 'delegate' as const, parent: coordinator } : { placement: 'standalone' as const },
  ]));
  return resolveExecutionTopology(roles, { ...topology, actors });
}

function reference<T>(items: Record<string, T>, key: string, label: string, path: string): T {
  if (!Object.hasOwn(items, key)) configProblem(path, `Unknown ${label}: ${key}`, `A configured ${label}`, Object.keys(items)[0]);
  return items[key];
}

/** Schedule consumers share the canonical schema, actors and reference diagnostics. No runtime effects. */
export function resolveScheduleDeclarations(config: Pick<FactoryConfig, 'roles' | 'topology' | 'context' | 'scheduling' | 'notifications'>, input: unknown) {
  const parsed = scheduleDeclarationsSchema.safeParse(input);
  if (!parsed.success) {
    const error = schemaConfigError(parsed.error, scheduleDeclarationsSchema, input);
    throw new ConfigValidationError(error.problems.map(problem => ({ ...problem, path: `scheduling.schedules.${problem.path}` })));
  }
  const graph = resolveExecutionTopology(config.roles, config.topology);
  for (const [id, entry] of Object.entries(parsed.data)) {
    const path = `scheduling.schedules.${id}`;
    reference(graph.actors, entry.owner, 'schedule owner role', `${path}.owner`);
    entry.audience.forEach((role, index) => {
      const ownerRoute = role === 'owner' && entry.backend === 'i247'
        && (config.scheduling?.threads.owner || Object.keys(config.notifications?.channels ?? {}).length);
      if (!ownerRoute) reference(graph.actors, role, 'schedule audience role', `${path}.audience[${index}]`);
    });
    if (entry.backend === 't3' && entry.contents.kind === 'context') {
      reference(config.context, entry.contents.reference, 'schedule context', `${path}.contents.reference`);
    }
  }
  return parsed.data;
}

/** Cross-references and filesystem checks supplement the existing schema. */
export function validateConfigReferences(config: FactoryConfig, baseDirectory: string) {
  {
    const project = config;
    const path = '$';
    for (const [i, rule] of (project.operatingRules ?? []).entries()) {
      rule.appliesTo.forEach((role, j) => reference(config.roles, role, 'operating rule role', `${path}.operatingRules[${i}].appliesTo[${j}]`));
    }
    checkConsistency(effectiveUnits(project, `${path}.policies.overrides`), `${path}.policies`);
    project.root = resolve(baseDirectory, project.root);
    validateContext(project, path);
    for (const [role, value] of Object.entries(config.roles)) {
      for (const [i, entry] of (value.context ?? []).entries()) {
        validateContextPath(project, entry.path, 'file', `roles.${role}.context[${i}].path`);
      }
    }
    validateDecisions(config, project, path);
    validateWorkflow(config, project, `${path}.workflow`);
  }
  if (config.capacitySource) {
    config.capacitySource.cwd = resolve(baseDirectory, config.capacitySource.cwd);
    config.capacitySource.cacheFile = resolve(baseDirectory, config.capacitySource.cacheFile);
  }
  validateCiJobs(config);
  validateRoles(config);
  validateSensorAdviceReferences(config);
  if (config.scheduling) resolveScheduleDeclarations(config, config.scheduling.schedules);
}

function validateContext(project: Project, prefix: string) {
  for (const [name, path] of Object.entries(project.context)) {
    const kind = name === 'directory' ? 'directory' : 'file';
    validateContextPath(project, path, kind, `${prefix}.context.${name}`, `context.${name}`);
  }
}

function validateContextPath(project: Project, path: string, kind: 'file' | 'directory', field: string, label = field) {
  let info;
  try { info = statSync(resolve(project.root, path), { throwIfNoEntry: false }); }
  catch { info = undefined; }
  if (!info || !(kind === 'directory' ? info.isDirectory() : info.isFile())) {
    configProblem(field, `Invalid ${label}: expected existing ${kind} at ${JSON.stringify(resolve(project.root, path))}`, `An existing ${kind} relative to project root ${project.root}`, kind === 'directory' ? 'docs' : 'README.md');
  }
}

function validateDecisions(config: FactoryConfig, project: Project, prefix: string) {
  const seen = new Set<string>();
  for (const [name, policy] of Object.entries(project.githubReadiness?.decisions ?? {})) {
    const path = `${prefix}.githubReadiness.decisions.${name}`;
    policy.roles.forEach((role, i) => reference(config.roles, role, 'decision role', `${path}.roles[${i}]`));
    const outcomes = project.githubReadiness!.taskDefaults?.outcomes.filter(row => ['review', 'decision'].includes(row.source)) ?? [];
    if (seen.has(policy.criterion)) configProblem(`${path}.criterion`, 'Decision criteria must be unique', 'A distinct outcome per decision', outcomes.find(row => row.id !== policy.criterion)?.id ?? 'TASK-REVIEW');
    seen.add(policy.criterion);
    if (!outcomes.some(row => row.id === policy.criterion)) configProblem(`${path}.criterion`, 'Decision criterion must name a configured review or decision outcome', 'A configured review or decision outcome ID', outcomes[0]?.id ?? 'TASK-REVIEW');
  }
}

function validateSensorAdviceReferences(config: FactoryConfig) {
  const settings = config.sensors?.board?.teamAdvice;
  if (!settings) return;
  const references = settings.workerRoles.map((role, index) => ({ role, path: `workerRoles[${index}]` }));
  settings.routes.forEach((route, index) => route.recipients.forEach((role, recipient) =>
    references.push({ role, path: `routes[${index}].recipients[${recipient}]` })));
  for (const { role, path } of references) {
    reference(config.roles, role, 'team-advice role', `sensors.board.teamAdvice.${path}`);
    reference(config.topology.actors, role, 'team-advice role', `sensors.board.teamAdvice.${path}`);
  }
}

function validateRoles(config: FactoryConfig) {
  for (const [name, settings] of Object.entries(config.t3?.management?.periodicRoles ?? {})) {
    const path = `t3.management.periodicRoles.${name}`;
    reference(config.roles, name, 'periodic management role', path);
    if (settings.reportTo) {
      reference(config.roles, settings.reportTo, 'periodic report role', `${path}.reportTo`);
      if (settings.reportTo !== config.topology.entrypoint && !config.roles[settings.reportTo].permissions.includes('task.assign')) {
        configProblem(`${path}.reportTo`, 'Periodic reports require a managed supervisor or coordinator thread', 'Use the entrypoint or the role with task.assign', config.topology.entrypoint);
      }
    }
  }
  for (const [name, role] of Object.entries(config.roles)) {
    reference(config.profiles, role.profile, 'profile', `roles.${name}.profile`);
    role.candidates?.forEach((id, index) => reference(config.profiles, id, 'profile', `roles.${name}.candidates[${index}]`));
  }
}

/** Both declarations describe the same required candidate jobs. */
function validateCiJobs(config: FactoryConfig) {
  const readiness = config.githubReadiness;
  if (!readiness?.ciSource) return;
  const checks = readiness.requiredChecks;
  const jobs = readiness.ciSource.requiredJobs;
  const checksOnly = checks.filter(name => !jobs.includes(name));
  const jobsOnly = jobs.filter(name => !checks.includes(name));
  if (checksOnly.length || jobsOnly.length) {
    configProblem('githubReadiness.ciSource.requiredJobs',
      `CI job names differ: requiredChecks only ${JSON.stringify(checksOnly)}; requiredJobs only ${JSON.stringify(jobsOnly)}`,
      'Equal case-sensitive membership in requiredChecks and ciSource.requiredJobs (order does not matter)', checks);
  }
}
