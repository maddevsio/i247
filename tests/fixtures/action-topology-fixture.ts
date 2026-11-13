import { configuration } from './fixture.js';

/** No acceptor: audit precedes CI and a human release decision precedes review. */
export function actionTopologyFixture() {
  const config = configuration();
  config.roles.dispatcher = config.roles[config.topology.coordinator];
  delete config.roles[config.topology.coordinator];
  config.topology.coordinator = 'dispatcher';
  config.roles.builder = config.roles.implementer;
  delete config.roles.implementer;
  config.roles.auditor = config.roles.reviewer;
  delete config.roles.reviewer;
  delete config.roles.acceptor;
  const settings = config.projects.example.githubReadiness!;
  const policy = { marker: 'Audit', verdicts: { positive: 'approve', negative: 'changes' }, required: 'any' as const, kind: 'agent' as const, guidance: 'code-review' as const, humanHandoff: false };
  settings.decisions = {
    audit: { ...policy, roles: ['auditor'], criterion: 'TASK-ACCEPTANCE' },
    release: { ...policy, roles: ['dispatcher'], criterion: 'HUMAN', kind: 'human' },
    inspect: { ...policy, roles: ['builder'], criterion: 'TASK-REVIEW' },
  };
  delete settings.decisionRoles;
  const [result, ci, review, audit] = settings.taskDefaults!.outcomes;
  settings.taskDefaults!.outcomes = [audit, ci, result,
    { id: 'HUMAN', source: 'decision', meaning: 'Human release', next: 'Ask human', requiredForDelivery: true }, review];
  return config;
}
