import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as ownerConfigFile from '../../src/config/tracked-config.js';
import type { FactoryConfig } from '../../src/config/config.js';
import { renameRoles } from './role-capability-fixture.js';


export function configuration(path = 'tests/fixtures/factory.yaml'): FactoryConfig {
  const config = ownerConfigFile.readTrackedConfig(path);
  config.id = 'example';
  config.state.directory = join(process.env.XDG_CACHE_HOME ?? tmpdir(), 'installation-state');
  Object.assign(config, { delivery: { ...config.delivery, freshness: 'head-contains-base' } });
  Object.assign(config.githubReadiness!, { delivery: { freshness: config.delivery.freshness } });
  config.ci = { runners: 1, precedence: 'always', staleQueuedMinutes: 60, localCheck: 'full' };
  delete config.workflow;
  delete config.operatingRules;
  delete config.operational;
  delete config.sensors;
  delete config.capacity.throttle;
  return config;
}

export const consumerRepository = 'acme/warehouse';
export const consumerConfigPath = '/tmp/consumer/factory.yaml';

/** Unrelated project facts: no copied internal docs, issue ids or repository names. */
export function consumerProjectConfig(project: FactoryConfig): FactoryConfig {
  const copy = structuredClone(project);
  copy.root = '/tmp/consumer';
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
  const config = { ...base,  ...consumerProjectConfig(base) , id: "consumer"};
  renameRoles(config);
  return config;
}
/** Route-only workflow for fixtures with their own readiness and decision evidence. */
export function deliveryWorkflowFixture(): NonNullable<FactoryConfig['workflow']> {
  return {
    entry: { roles: ['coordinator'], method: 'Assign approved work' },
    initial: 'delivery',
    stages: {
      delivery: { owner: { roles: ['coordinator'] }, entry: ['Evidence verified'], output: 'Verified delivery', criteria: [], terminal: false,
        transitions: [{ to: 'done', when: 'Delivery verified' }] },
      done: { owner: { roles: ['coordinator'] }, entry: ['Delivery verified'], output: 'Delivery recorded', criteria: [], terminal: true, transitions: [] },
    },
  };
}

export const orcaProfileModels = {
  claude: 'claude-fable-5-2',
  kimi: 'kimi-code/k3',
  gemini: 'gemini-4-hydrogen',
  codex: 'gpt-6.2-sol',
  'fixture-agent': 'fixture-model',
};
