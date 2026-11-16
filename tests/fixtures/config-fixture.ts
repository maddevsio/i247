import * as ownerConfigFile from '../../src/config/tracked-config.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { renameRoles } from './role-capability-fixture.js';


export function configuration(path = 'tests/fixtures/factory.yaml'): FactoryConfig {
  const config = ownerConfigFile.readTrackedConfig(path);
  config.projects = { example: config.projects.i247 ?? config.projects.example };
  Object.assign(config.projects.example, { delivery: { ...config.projects.example.delivery, freshness: 'head-contains-base' } });
  Object.assign(config.projects.example.githubReadiness!, { delivery: { freshness: config.projects.example.delivery.freshness } });
  config.projects.example.ci = { runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full' };
  delete config.projects.example.workflow;
  delete config.projects.example.operatingRules;
  delete config.projects.example.operational;
  delete config.projects.example.sensors;
  delete config.projects.example.capacity.throttle;
  return config;
}

export const consumerRepository = 'acme/warehouse';
export const consumerConfigPath = '/tmp/consumer/factory.yaml';

/** Unrelated project facts: no copied internal docs, issue ids or repository names. */
export function consumerProjectConfig(project: FactoryConfig['projects'][string]): FactoryConfig['projects'][string] {
  const copy = structuredClone(project);
  copy.root = '/tmp/consumer';
  copy.handover = { driver: 'github', issue: 77 };
  copy.supervisor = { threadId: 'consumer-supervision-thread' };
  copy.deliveryAuthority = { kind: 'delegated-product-owner', threadId: 'consumer-supervision-thread', scope: 'Approved consumer tasks' };
  copy.githubReadiness!.repository = consumerRepository;
  copy.githubReadiness!.ciSource = { repository: consumerRepository, workflow: 'check.yml', requiredJobs: ['check'] };
  copy.githubReadiness!.delivery = { freshness: 'merge-result' };
  copy.delivery = { ...copy.delivery, freshness: 'merge-result' };
  copy.context = { entry: 'PRODUCT.md', directory: 'handbook', product: 'PRODUCT.md', architecture: 'handbook/architecture.md', reference: 'handbook/interfaces.md' };
  return copy;
}

/** Rename roles and topology so a default installation role cannot satisfy the smoke. */
export function consumerConfig() {
  const base = configuration();
  const config = { ...base, projects: { consumer: consumerProjectConfig(base.projects.example) } };
  renameRoles(config);
  return config;
}
