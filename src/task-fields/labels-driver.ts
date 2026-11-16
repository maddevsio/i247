import { VerbRefusal } from '../model/verb-refusal.js';
import type { FactoryConfig } from '../config/config.js';
import type { TaskFieldsDriver } from './task-fields-driver.js';
import { labelsFieldId, labelsInventory, labelsReadIssue } from './labels-read.js';
import { labelsPublishBatch } from './labels-write.js';
import { nativeGraph, resolveNativeReference } from '../native/native-graph.js';
import { rankedPriorities } from '../config/task-priority.js';

type Selection = { tasks?: FactoryConfig['projects'][string]['tasks']; priorities?: FactoryConfig['projects'][string]['priorities'] };

/** Adapt labels/body relations to the existing driver representation and durable plans. */
export function labelsDriver(base: TaskFieldsDriver, selection: Selection): TaskFieldsDriver {
  const priorities = selection.priorities ?? ['critical', 'high', 'medium', 'low'];
  const types = selection.tasks?.types ?? ['Task', 'Feature', 'Bug', 'Epic'];
  const priorityOptions: TaskFieldsDriver['priorityOptions'] = values => Object.fromEntries(values.map(value => {
    const name = typeof value === 'string' ? value : value.name;
    return [name, name];
  }));
  const catalog: TaskFieldsDriver['catalog'] = () => ({ field: { id: labelsFieldId, options: Object.keys(priorityOptions(priorities)).map(name => ({ id: `priority:${name}`, name })) }, types: types.map(name => ({ id: `type:${name}`, name, isEnabled: true })) });
  const policy: TaskFieldsDriver['priorityPolicy'] = (values, option) => {
    if (option === null) return undefined;
    const found = rankedPriorities(values).find(value => value.name === option);
    if (!found) throw new VerbRefusal(`Labels priority ${option} has no configured policy`);
    return found;
  };
  const resolve: TaskFieldsDriver['resolveReference'] = reference => resolveNativeReference(reference, labelsReadIssue);
  const blocker: TaskFieldsDriver['deliveryBlocker'] = (values, option, issues) => {
    if (policy(values, option)?.blocksOtherDeliveries) return null;
    const blocked = issues.filter(issue => issue.state === 'OPEN' && policy(values, base.priority(issue))?.blocksOtherDeliveries);
    return blocked.length ? `Delivery blocked by priority: ${blocked.map(issue => '#' + issue.number).join(', ')}` : null;
  };
  return { ...base, catalog, catalogSelection: '', readIssue: labelsReadIssue, publishBatch: labelsPublishBatch,
    issueSelection: 'id number url state', priorityOptions, priorityPolicy: policy,
    taskPriority: (values, option) => {
      policy(values, option);
      return option ?? 'unprioritized';
    },
    validatePriorityCatalog: (values, observed) => { for (const option of Object.values(priorityOptions(values))) base.option(observed, option); },
    graph: (initial, operations) => nativeGraph(initial, operations, resolve), resolveReference: resolve,
    deliveryBlocker: blocker,
    observePriorityPolicies: project => labelsInventory(project.githubReadiness!.repository).filter(source => source.state === 'open').map(source => {
      const issue = labelsReadIssue(project.githubReadiness!.repository, source.number);
      return { ...issue, policy: policy(project.priorities, base.priority(issue)) };
    }),
    observeDeliveryAdmission: (project, number) => {
      const issue = labelsReadIssue(project.githubReadiness!.repository, number);
      if (issue.state === 'CLOSED') return null;
      base.requireDependencies(issue);
      return blocker(project.priorities, base.priority(issue), labelsInventory(project.githubReadiness!.repository).map(source => labelsReadIssue(project.githubReadiness!.repository, source.number)));
    },
  };
}
