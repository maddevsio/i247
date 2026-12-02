import type { FactoryConfig } from '../config/config.js';

export function queueCapacity(config: FactoryConfig) {
  const management = config.t3?.management;
  return management && management.params.issue === undefined && (config.tasks.driver === 'native' || config.workflow?.management !== undefined)
    ? config.tasks.maxActive ?? null
    : null;
}

export function queueTaskKey(parent: string, issue: number) {
  return `${parent}/issue-${issue}`;
}

export function workflowTaskParent(run: string) {
  const queued = /^(.*)\/issue-([1-9][0-9]*)$/.exec(run);
  return queued ? { parent: queued[1], issue: Number(queued[2]) } : { parent: run, issue: null };
}
