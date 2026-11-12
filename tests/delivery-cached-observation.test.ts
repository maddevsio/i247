import { data, prepareDeliveryCandidate, verbState } from './task-verb-fixture.js';
import { expect, it } from 'vitest';
import { observePr, readinessForIssue } from '../src/pr-observation.js';
import { runTaskVerb } from '../src/task-verbs.js';

it('retains durable retirement before delivery when the caller supplies candidate observations', () => {
  prepareDeliveryCandidate();
  const settings = readinessForIssue(verbState.f.config.projects.example.githubReadiness!, 8);
  const candidate = observePr(settings, 17);
  const result = runTaskVerb(verbState.f.config, data.actors.coordinator,
    { command: 'deliver', projectId: 'example', issue: 8, pr: 17 }, undefined,
    { ci: new Map(), briefs: new Map(), candidate });
  expect(result).toMatchObject({ merged: true, closed: true });
  expect(verbState.f.state().delivery?.sha).toBe(data.candidateSha);
});
