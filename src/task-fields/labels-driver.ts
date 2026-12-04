import { VerbRefusal } from '../model/verb-refusal.js';
import type { FactoryConfig } from '../config/config.js';
import type { TaskFieldsDriver } from './task-fields-driver.js';
import { labelsFieldId, labelsInventory, labelsPriority, labelsReadIssue, labelsReadIssueWithInventory } from './labels-read.js';
import { labelsPublishBatch } from './labels-write.js';
import { nativeGraph, resolveNativeReference } from '../native/native-graph.js';
import { nativeReference } from '../native/native-schema.js';
import { rankedPriorities } from '../config/task-priority.js';

type Selection = { tasks?: FactoryConfig['tasks']; priorities?: FactoryConfig['priorities']; githubReadiness?: FactoryConfig['githubReadiness']; repository?: string; bodyWriter?: string; taskSections?: string[] };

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
  const storage = selection.githubReadiness ?? (selection.repository && selection.bodyWriter
    ? { repository: selection.repository, bodyWriter: selection.bodyWriter, taskSections: selection.taskSections } : undefined);
  const readIssue: TaskFieldsDriver['readIssue'] = (repository, issue) => labelsReadIssue(repository, issue, storage);
  const resolve: TaskFieldsDriver['resolveReference'] = reference => resolveNativeReference(reference, readIssue);
  const blocker = <Issue extends { number: number }>(values: FactoryConfig['priorities'], option: string | null, issues: Issue[], openPriority: (issue: Issue) => string | null) => {
    if (policy(values, option)?.blocksOtherDeliveries) return null;
    const blocked = issues.filter(issue => policy(values, openPriority(issue))?.blocksOtherDeliveries);
    return blocked.length ? `Delivery blocked by priority: ${blocked.map(issue => '#' + issue.number).join(', ')}` : null;
  };
  return { ...base, catalog, catalogSelection: '', readIssue, publishBatch: operations => labelsPublishBatch(operations, storage),
    issueSelection: 'id number url state', priorityOptions, priorityPolicy: policy,
    taskPriority: (values, option) => {
      policy(values, option);
      return option ?? 'unprioritized';
    },
    validatePriorityCatalog: (values, observed) => { for (const option of Object.values(priorityOptions(values))) base.option(observed, option); },
    graph: (initial, operations) => nativeGraph(initial, operations, resolve), resolveReference: resolve,
    deliveryBlocker: (values, option, issues) => blocker(values, option, issues, issue => issue.state === 'OPEN' ? base.priority(issue) : null),
    observePriorityPolicies: project => {
      const repository = project.githubReadiness!.repository;
      return labelsInventory(repository).filter(source => source.state === 'open').map(source => {
        const issue = nativeReference.parse({ id: source.node_id, number: source.number, url: source.html_url, state: 'OPEN' });
        base.assertIdentity(repository, source.number, issue);
        return { number: issue.number, policy: policy(project.priorities, labelsPriority(source)) };
      });
    },
    observeDeliveryAdmission: (project, number) => {
      const { issue, inventory } = labelsReadIssueWithInventory(project.githubReadiness!.repository, number, project.githubReadiness);
      if (issue.state === 'CLOSED') return null;
      base.requireDependencies(issue);
      const priorities = inventory.map(source => ({ number: source.number, state: source.state, priority: labelsPriority(source) }));
      return blocker(project.priorities, base.priority(issue), priorities, source => source.state === 'open' ? source.priority : null);
    },
  };
}
