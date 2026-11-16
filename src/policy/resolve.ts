import { decisionsFor } from '../config/decision-policy.js';
import type { FactoryConfig } from '../config/config.js';
import { configProblem } from '../config/config-diagnostics.js';
import { policyRegistry } from './registry.js';
import type { Scope, Unit } from './unit.js';

export function effectiveUnits(project: FactoryConfig['projects'][string], prefix: string, registry = policyRegistry) {
  const overrides = project.policies?.overrides ?? {};
  for (const id of Object.keys(overrides)) {
    if (!registry.some(unit => unit.id === id)) configProblem(`${prefix}.${id}`, `Unknown policy ${id}`, 'A built-in policy id', registry.map(unit => unit.id));
  }
  return registry.map(unit => {
    const override = overrides[unit.id];
    for (const key of Object.keys(override?.params ?? {})) {
      const definition = unit.params[key];
      if (!definition || 'fromConfig' in definition) configProblem(`${prefix}.${unit.id}.params.${key}`, `Policy ${unit.id}: unknown or config-bound parameter ${key}`, 'An unbound declared parameter', Object.keys(unit.params).filter(k => 'default' in unit.params[k]));
    }
    const params = Object.fromEntries(Object.entries(unit.params).map(([key, definition]) => {
      const value = 'fromConfig' in definition ? definition.fromConfig(project) : override?.params && Object.hasOwn(override.params, key) ? override.params[key] : definition.default;
      const result = definition.schema.safeParse(value);
      if (!result.success) configProblem(`${prefix}.${unit.id}.params.${key}`, `Policy ${unit.id}: invalid parameter ${key}`, result.error.message, value);
      return [key, result.data];
    }));
    return { unit, params, enabled: override?.enabled !== false };
  });
}

/** Only same-scope actions and declared parameter ordering are checked in v1. */
export function checkConsistency(units: ReturnType<typeof effectiveUnits>, prefix: string) {
  const actions = new Map<string, { id: string; effect: string }>();
  for (const { unit, params, enabled } of units) {
    if (!enabled || !unit.claim) continue;
    const claim = unit.claim;
    if ('lower' in claim) {
      if (Number(params[claim.lower]) > Number(params[claim.upper])) configProblem(prefix, `Policy ${unit.id}: ${claim.lower} must be <= ${claim.upper}`, 'Ordered parameters', { [claim.lower]: params[claim.upper] });
    } else {
      const key = JSON.stringify([scopeKey(unit.applies), scopeKey(claim.scope), claim.action]);
      const previous = actions.get(key);
      if (previous && previous.effect !== claim.effect) configProblem(prefix, `Policy contradiction: ${previous.id}, ${unit.id}`, 'No same-scope required/forbidden action', claim.action);
      actions.set(key, { id: unit.id, effect: claim.effect });
    }
  }
}

function scopeKey(scope: Scope) {
  return [scope.audience, ...[scope.roles, scope.stages, scope.verbs].map(values => values ? [...values].sort() : null)];
}

type Consumer = { role: string; stage?: string; verb?: string; point: 'briefing' | 'turn'; closedIssues?: string[] };
/** Pure selection: no implicit clock, collection, or authority. Unknown expiry retains advice. */
export function resolvePolicies(config: FactoryConfig, projectId: string, consumer: Consumer, registry: Unit[] = policyRegistry) {
  const project = config.projects[projectId];
  const units = effectiveUnits(project, `projects.${projectId}.policies.overrides`, registry);
  const matches = ({ unit, enabled }: typeof units[number]) => enabled && unit.deliver.some(delivery => delivery.point === consumer.point && (!delivery.verbs || (consumer.verb !== undefined && delivery.verbs.includes(consumer.verb))))
    && matchesAudience(config, consumer.role, unit.applies)
    && (!unit.applies.roles || unit.applies.roles.includes(consumer.role))
    && (!unit.applies.stages || (consumer.stage !== undefined && unit.applies.stages.includes(consumer.stage)))
    && (!unit.applies.verbs || (consumer.verb !== undefined && unit.applies.verbs.includes(consumer.verb)))
    && (!unit.until || !consumer.closedIssues?.includes(`${unit.until.repository}#${unit.until.number}`));
  const context = {
    decision: project.githubReadiness ? Object.values(decisionsFor(project.githubReadiness)).some(policy => policy.roles.includes(consumer.role)) : false,
    submitting: config.roles[consumer.role]?.permissions.includes('work.submit') === true,
  };
  const selected = new Map(units.filter(matches).map(row => [`${row.unit.id}@${row.unit.version}`, row]));
  return [...selected.values()].sort((a, b) => a.unit.id.localeCompare(b.unit.id)).map(({ unit, params }) => unit.render(params, context));
}

function matchesAudience(config: FactoryConfig, role: string, scope: Scope) {
  if (scope.audience === 'coordination') return role === config.topology.coordinator;
  if (scope.audience === 'supervision') return config.roles[role]?.permissions.includes('supervision.read') === true;
  return true;
}
