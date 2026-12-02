import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { managementKey, recordManagementRun } from '../../src/runtime/management-state.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { implementationRoute } from '../../src/task/workflow-implementation.js';
import { managementRoute } from '../../src/task/workflow-task-admission.js';
import { declarativeStartupYaml, withStartupFixture } from '../fixtures/onboarding/startup.js';

const owner = { threadId: 'coordinator', environment: 'fixture' };

it('projects the declared management owners and explicit task operations onto the active run', async () => {
  await withStartupFixture(async ({ config: original, path }) => {
    const yaml = declarativeStartupYaml(original);
    yaml.set('t3', { environmentId: owner.environment, management: {
      ref: 'i247-management', params: { project: 'fixture', taskBase: 'main' },
    } });
    yaml.setIn(['roles', 'publisher'], yaml.getIn(['roles', 'coordinator']));
    yaml.setIn(['workflow', 'stages', 'delivery', 'owner', 'roles'], ['publisher']);
    yaml.setIn(['workflow', 'management', 'escalations', 'taskBlocked'], 'reviewer');
    yaml.deleteIn(['workflow', 'management', 'schedules']);
    writeFileSync(path, String(yaml));
    const config = loadConfig(path);
    const key = managementKey(path);
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    const admitted = await recordQueueAssignment(config, key, { parent: 'run', checkpoint: 'assign', coordinator: owner, issue: 878 },
      () => ({ requirements: 'approved docs edit', external: [] }));
    expect(admitted?.issue).toBe(878);
    await expect(managementRoute(path)).resolves.toMatchObject({
      coordinator: { role: 'coordinator' },
      declarative: { delivery: { role: 'publisher', stage: 'delivery', projectMerge: false }, blocker: { role: 'reviewer' } },
    });
    const task = implementationRoute(path, 878);
    expect(task.role).toBe('implementer');
    expect(task.taskRoute?.stages.map(stage => stage.operation)).toEqual(['implementation', 'ci', 'review', 'acceptance', 'delivery', 'terminal']);
  });
});
