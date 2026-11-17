import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { githubCommandContext } from '../../src/cli/github-cli-context.js';
import { issueWriter } from '../../src/findings/finding-authority.js';
import { retainedOperation } from '../../src/publication/mutation-retry.js';
import { desiredScenario } from '../fixtures/operational-config-fixture.js';

it('refuses absent repository authority for reads, writes and retained retries before network access', () => {
  const s = desiredScenario();
  delete s.config.githubReadiness;
  writeFileSync(s.file, JSON.stringify(s.config));
  const startup = { config: s.file, project: s.config.id, role: 'coordinator', session: 'actual-session', issue: '8' };
  expect(() => githubCommandContext(startup, false)).toThrow('readiness contract');
  expect(() => issueWriter(startup, 'task.create')).toThrow('repository');
  expect(() => issueWriter({ ...startup, project: 'foreign' }, 'task.create')).toThrow('repository');
  expect(() => retainedOperation(s.config, { projectId: s.config.id, issue: 8, requestId: 'unavailable', action: 'retry' }, 'github.update')).toThrow('BODY contract');
});
