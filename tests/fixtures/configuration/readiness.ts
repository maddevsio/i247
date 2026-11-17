import type { FactoryConfig } from '../../../src/config/config.js';

export function readinessConfiguration(config: FactoryConfig) {
  config.priorities = ['high', 'medium', 'low'];
  config.githubReadiness!.testFixture = true;
  config.githubReadiness!.taskDefaults!.outcomes = [
    { id: 'TASK-IMPL', meaning: 'Assigned worker result', source: 'result', next: 'Owner records evidence', requiredForDelivery: true },
    { id: 'TASK-CHECK', meaning: 'Exact candidate CI', source: 'ci', next: 'Observe checks', requiredForDelivery: true },
    { id: 'TASK-REVIEW', meaning: 'Independent review', source: 'review', next: 'Independent review required', requiredForDelivery: true },
    { id: 'TASK-ACCEPTANCE', meaning: 'Independent acceptance', source: 'decision', next: 'Acceptor records decision', requiredForDelivery: true },
  ];
  delete config.githubReadiness!.decisions;
  config.githubReadiness!.decisionRoles = { review: ['reviewer'], acceptance: ['acceptor'] };
}
