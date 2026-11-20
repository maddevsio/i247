import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { assign, data, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';
import * as ownerTaskStatus from '../../src/task/task-status.js';


it.each(['legacy', 'verb'])('assigns purpose scopes independently of %s primary scope and exposes a failed review in task and PR status', protocol => {
  verbState.f.config.githubReadiness!.taskDefaults!.outcomes.push(
    { id: 'CI', meaning: 'Candidate CI', source: 'ci', next: 'Observe checks', requiredForDelivery: true },
  );
  if (protocol === 'verb') {
    const state = verbState.f.state(); state.assignment = null; state.binding = null; verbState.f.setState(state);
    assign('implementer', data.actors.implementer.sessionId);
  }
  expect(verbState.f.state().assignment!.scope).toEqual(protocol === 'legacy' ? ['SCOPE'] : ['SCOPE', 'REVIEW', 'ACCEPTANCE', 'CI']);
  run('task-impl', { pr: 17, summary: 'Bounded primary result' });
  assign();
  expect(verbState.f.state().decisionAssignments[0].scope).toEqual(['REVIEW']);
  review(); assign('acceptor');
  expect(verbState.f.state().decisionAssignments[1].scope).toEqual(['ACCEPTANCE']);
  review('changes');
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  expect(ownerTaskStatus.projectTaskStatus(settings, 8).decisions).toContainEqual(expect.objectContaining({ scope: 'REVIEW', decision: asymmetric.objectContaining({ verdict: 'failed' }) }));
  expect(ownerPrStatus.prStatus(settings, observePr(settings, 17)).rows).toContainEqual(expect.objectContaining({ id: 'REVIEW', status: asymmetric.stringContaining('failed') }));
});


it('rejects a wrongly scoped review and recovers through release and reassign, including an existing receipt', () => {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign();
  const wrong = verbState.f.state(); wrong.decisionAssignments[0].scope = ['SCOPE']; verbState.f.setState(wrong);
  expect(() => review('changes')).toThrow('no current-cycle review criterion');
  expect(() => review('changes')).toThrow('release and reassign');
  expect(verbState.comments).toHaveLength(0);
  run('task-release', { targetRole: 'reviewer' }, data.actors.coordinator);
  assign(); review('changes');
  expect(verbState.f.state().decisionAssignments.map(a => [a.active, a.scope])).toEqual([[false, ['SCOPE']], [true, ['REVIEW']]]);
  expect(verbState.comments).toHaveLength(1);
});


it('refuses review success on retry when the configured review criterion or decision role is removed', () => {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign(); review();
  const settings = verbState.f.config.githubReadiness!;
  delete settings.decisionRoles;
  expect(() => review()).toThrow('no current-cycle review criterion');
  settings.taskDefaults!.outcomes = settings.taskDefaults!.outcomes.filter(row => row.source !== 'review');
  expect(() => review()).toThrow('no current-cycle review criterion');
  expect(verbState.comments).toHaveLength(1);
});
