import type { FactoryConfig } from './config.js';

type Project = FactoryConfig['projects'][string];

/** Read the configured model with decision/topology/outcome references resolved.
 * Returns undefined for legacy projects. No state, assignment or command is changed.
 */
export function readWorkflow(config: FactoryConfig, project: Project) {
  if (!project.workflow) return undefined;
  const outcomes = project.githubReadiness?.taskDefaults?.outcomes ?? [];
  return {
    initial: project.workflow.initial,
    stages: Object.fromEntries(Object.entries(project.workflow.stages).map(([id, stage]) => {
      const decision = 'decision' in stage.owner ? project.githubReadiness!.decisions![stage.owner.decision] : undefined;
      const roles = 'roles' in stage.owner ? stage.owner.roles : decision?.roles ?? [config.topology.coordinator];
      const criteria = [...new Set([...stage.criteria, ...(decision ? [decision.criterion] : [])])];
      return [id, { ...stage, roles: [...roles], criteria: criteria.map(key => ({ ...outcomes.find(row => row.id === key)! })) }];
    })),
  };
}
