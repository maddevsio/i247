import { assign, data, recoverDelivery, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerTaskVerbs from '../../src/task/task-verbs.js';
import * as ownerVerbPublication from '../../src/cli/verb-publication.js';
import * as ownerVerbRefusal from '../../src/model/verb-refusal.js';




it('rejects unknown projects and absent assignments without manufacturing identity', () => {
  expect(() => ownerTaskVerbs.runTaskVerb(verbState.f.config, data.actors.implementer, { command: 'task-start', projectId: 'constructor', issue: 8 })).toThrow('GitHub readiness contract');
  const state = verbState.f.state();
  state.assignment = null;
  state.binding = null;
  verbState.f.setState(state);
  expect(() => review()).toThrow('owned');
  expect(() => assign()).toThrow('Active primary');
  expect(() => run('task-release', { targetRole: 'implementer' }, data.actors.coordinator)).toThrow('Exactly one');
  verbState.f.clearFacts();
  expect(() => run('task-cleanup')).toThrow('own task');
  expect(() => run('task-release', { targetRole: 'implementer' }, data.actors.coordinator)).toThrow('Exactly one');
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow(ownerVerbRefusal.VerbRefusal);
});



it('rejects stale review publication and verifies each external delivery readback', () => {
  const settings = ownerPrObservation.readinessForIssue(verbState.f.config.githubReadiness!, 8);
  expect(() => ownerVerbPublication.publishReviewComment(settings, 17, data.previousSha, 'approve', 'Notes', 'receipt')).toThrow('candidate changed');
  run('task-impl', { pr: 17, summary: 'Done' });
  verbState.f.pull.draft = false;
  verbState.f.pull.state = 'closed';
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('open, ready');
  verbState.f.pull.state = 'open'; verbState.uncertain = 'unmerged';
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Merge readback');
  verbState.uncertain = 'changed';
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('Merge readback');
  verbState.f.pull.head.sha = data.candidateSha;
  expect(recoverDelivery('closure', 'closure readback')).toMatchObject({ closed: true });
});