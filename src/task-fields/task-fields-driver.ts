import type { FactoryConfig } from '../config/config.js';
import { labelsDriver } from './labels-driver.js';
import { observeDeliveryAdmission, requireNativeDependencies, requireNativeIssueType } from '../native/native-admission.js';
import { nativeCatalog, nativeCatalogSelection, nativeOption, nativeType } from '../native/native-catalog.js';
import { nativeGraph, resolveNativeReference } from '../native/native-graph.js';
import { nativePlanSchema, planNative, requireCatalogPlan } from '../native/native-plan.js';
import { loadNativePlan, saveNativePlan } from '../native/native-plan-store.js';
import { deliveryBlocker, observePriorityPolicies, priorityPolicy, taskPriority, validatePriorityCatalog } from '../native/native-policy.js';
import { priorityOptions } from '../native/native-priority.js';
import { assertNativeIdentity, completeNativeIssue, nativeDependencies, nativeInRepository, nativeIssueSelection, nativePriority, readNativeIssue } from '../native/native-read.js';
import { nativeIssueSchema } from '../native/native-schema.js';
import { publishNativeBatch } from '../native/native-write.js';
import type { NativeIssue } from '../native/native-schema.js';
import type { NativeIntent } from '../native/native-plan.js';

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

type Selection = { tasks?: FactoryConfig['tasks']; priorities?: FactoryConfig['priorities']; githubReadiness?: FactoryConfig['githubReadiness']; repository?: string; bodyWriter?: string; taskSections?: string[] };
export function taskFieldsDriver(selection: 'native' | 'labels' | Selection = 'native'): TaskFieldsDriver {
  const driver = typeof selection === 'string' ? selection : selection.tasks?.driver;
  return driver === 'labels' ? labelsDriver(native, typeof selection === 'string' ? {} : selection) : native;
}
