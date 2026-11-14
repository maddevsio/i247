import { validateWorkflow } from './workflow-validation.js';
import { resolve } from 'node:path';
import { statSync } from 'node:fs';
import type { FactoryConfig } from './config.js';
import { configProblem } from './config-diagnostics.js';

type Project = FactoryConfig['projects'][string];

function reference<T>(items: Record<string, T>, key: string, label: string, path: string): T {
  if (!Object.hasOwn(items, key)) configProblem(path, `Unknown ${label}: ${key}`, `A configured ${label}`, Object.keys(items)[0]);
  return items[key];
}

/** Cross-references and filesystem checks supplement the existing schema. */
export function validateConfigReferences(config: FactoryConfig, baseDirectory: string) {
  for (const [id, project] of Object.entries(config.projects)) {
    const path = `projects.${id}`;
    for (const [i, rule] of (project.operatingRules ?? []).entries()) {
      rule.appliesTo.forEach((role, j) => reference(config.roles, role, 'operating rule role', `${path}.operatingRules[${i}].appliesTo[${j}]`));
    }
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
  validateRoles(config);
  const coordinator = reference(config.roles, config.topology.coordinator, 'coordinator role', 'topology.coordinator');
  if (coordinator.permissions.some(tool => ['github.decision', 'verification.run', 'work.submit', 'review.record', 'acceptance.record'].includes(tool))) {
    configProblem(`roles.${config.topology.coordinator}.permissions`, 'Coordinator cannot own specialist assignments, read domain context or submit specialist evidence', 'Coordinator capabilities', ['github.update', 'capacity.snapshot']);
  }
  config.topology.observers.forEach((observer, i) => {
    const role = reference(config.roles, observer, 'observer role', `topology.observers[${i}]`);
    if (role.permissions.some(tool => tool !== 'capacity.snapshot')) {
      configProblem(`roles.${observer}.permissions`, `Observer supports capacity only: ${observer}`, 'Capacity capabilities only', ['capacity.snapshot']);
    }
  });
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

function validateRoles(config: FactoryConfig) {
  for (const [name, role] of Object.entries(config.roles)) {
    reference(config.profiles, role.profile, 'profile', `roles.${name}.profile`);
    for (const [i, candidate] of (role.candidates ?? []).entries()) {
      const path = `roles.${name}.candidates[${i}]`;
      const profile = reference(config.profiles, candidate.profile, 'candidate profile', `${path}.profile`);
      if (profile.provider !== candidate.provider || profile.model !== candidate.model) configProblem(path, 'Candidate selectors must match configured profile', 'Provider and model matching the selected profile', { profile: candidate.profile, provider: profile.provider, model: profile.model });
    }
  }
}
