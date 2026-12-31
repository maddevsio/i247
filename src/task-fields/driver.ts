import { requireIssueOwnership } from '../task/cooperative-ownership.js';
import type { FactoryConfig } from '../config/config.js';
import { labelsDriver } from './labels-driver.js';
import { observeDeliveryAdmission, requireNativeDependencies, requireNativeIssueType } from '../native/admission.js';
import { nativeCatalog, nativeCatalogSelection, nativeOption, nativeType } from '../native/catalog.js';
import { nativeGraph, resolveNativeReference } from '../native/graph.js';
import { nativeTarget, nativePlanSchema, planNative, requireCatalogPlan } from '../native/plan.js';
import { loadNativePlan, saveNativePlan } from '../native/plan-store.js';
import { deliveryBlocker, observePriorityPolicies, priorityPolicy, taskPriority, validatePriorityCatalog } from '../native/policy.js';
import { priorityOptions } from '../native/priority.js';
import { assertNativeIdentity, completeNativeIssue, nativeDependencies, nativeInRepository, nativeIssueSelection, nativePriority, readNativeIssue } from '../native/read.js';
import { nativeIssueSchema } from '../native/schema.js';
import { publishNativeBatch } from '../native/write.js';
import type { NativeIssue } from '../native/schema.js';
import type { NativeIntent } from '../native/plan.js';

export type TaskFieldsIssue = NativeIssue;
export type TaskFieldsIntent = NativeIntent;

/** Metadata reads, plans, writes and admission share one driver boundary.
 * Keep the existing observation and durable retry contracts intact. */
export interface TaskFieldsDriver {
  observeDeliveryAdmission: typeof observeDeliveryAdmission;
  requireDependencies: typeof requireNativeDependencies;
  requireIssueType: typeof requireNativeIssueType;
  catalog: typeof nativeCatalog;
  catalogSelection: string;
  option: typeof nativeOption;
  type: typeof nativeType;
  graph: (initial: Parameters<typeof nativeGraph>[0], operations: Parameters<typeof nativeGraph>[1]) => ReturnType<typeof nativeGraph>;
  resolveReference: (reference: Parameters<typeof resolveNativeReference>[0]) => ReturnType<typeof resolveNativeReference>;
  planSchema: typeof nativePlanSchema;
  plan: typeof planNative;
  requireCatalogPlan: typeof requireCatalogPlan;
  loadPlan: typeof loadNativePlan;
  savePlan: typeof saveNativePlan;
  deliveryBlocker: typeof deliveryBlocker;
  observePriorityPolicies: (project: FactoryConfig) => Pick<ReturnType<typeof observePriorityPolicies>[number], 'number' | 'policy'>[];
  priorityPolicy: typeof priorityPolicy;
  taskPriority: typeof taskPriority;
  validatePriorityCatalog: typeof validatePriorityCatalog;
  priorityOptions: typeof priorityOptions;
  assertIdentity: typeof assertNativeIdentity;
  completeIssue: typeof completeNativeIssue;
  dependencies: typeof nativeDependencies;
  inRepository: typeof nativeInRepository;
  issueSelection: string;
  priority: typeof nativePriority;
  readIssue: typeof readNativeIssue;
  issueSchema: typeof nativeIssueSchema;
  publishBatch: typeof publishNativeBatch;
}

const native: TaskFieldsDriver = {
  observeDeliveryAdmission: observeDeliveryAdmission,
  requireDependencies: requireNativeDependencies,
  requireIssueType: requireNativeIssueType,
  catalog: nativeCatalog,
  catalogSelection: nativeCatalogSelection,
  option: nativeOption,
  type: nativeType,
  graph: nativeGraph,
  resolveReference: resolveNativeReference,
  planSchema: nativePlanSchema,
  plan: planNative,
  requireCatalogPlan: requireCatalogPlan,
  loadPlan: loadNativePlan,
  savePlan: saveNativePlan,
  deliveryBlocker: deliveryBlocker,
  observePriorityPolicies: observePriorityPolicies,
  priorityPolicy: priorityPolicy,
  taskPriority: taskPriority,
  validatePriorityCatalog: validatePriorityCatalog,
  priorityOptions: priorityOptions,
  assertIdentity: assertNativeIdentity,
  completeIssue: completeNativeIssue,
  dependencies: nativeDependencies,
  inRepository: nativeInRepository,
  issueSelection: nativeIssueSelection,
  priority: nativePriority,
  readIssue: readNativeIssue,
  issueSchema: nativeIssueSchema,
  publishBatch: publishNativeBatch,
};

export type TaskFieldsSelection = FactoryConfig | { tasks?: FactoryConfig['tasks']; priorities?: FactoryConfig['priorities']; installation?: FactoryConfig; taskSections?: string[] };
export function taskFieldsDriver(selection: 'native' | 'labels' | TaskFieldsSelection = 'native'): TaskFieldsDriver {
  const driver = typeof selection === 'string' ? selection : selection.tasks?.driver;
  if (driver === 'labels') return labelsDriver(native, typeof selection === 'string' ? {} : selection);
  if (typeof selection === 'string') return native;
  const config = 'policy' in selection ? selection : selection.installation;
  if (!config?.policy.labelPrefix) return native;
  return { ...native, publishBatch: plan => publishNativeBatch(plan, operation => {
    const require = (id: string) => {
      const target = nativeTarget(plan, id);
      requireIssueOwnership(config.policy, target.repository, target.number);
    };
    require(operation.issue);
    if (operation.kind === 'parent' || operation.kind === 'dependency') require(operation.to ?? operation.from!);
  }) };
}
