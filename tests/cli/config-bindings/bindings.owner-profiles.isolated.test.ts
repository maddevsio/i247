import './mocks.js';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { prepareOnboardingGit } from '../../fixtures/onboarding/startup.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { recordProfileApproval, resolvedRoleProfiles } from '../../../src/state/owner-profiles.js';
import { check, directory, fixture, github } from './fixture.js';

it('reports technical availability separately from pending, recorded and changed owner approvals', async () => {
  const config = fixture();
  prepareOnboardingGit(directory.path);
  config.root = directory.path;
  config.context = {};
  for (const role of Object.values(config.roles)) delete role.context;
  config.state.directory = join(directory.path, '.state');
  config.delivery.targetBranch = 'dev';
  github(config);
  coreStore(config).initialize();
  const verify = async (ownerApproval: string) => {
    const report = await check(config);
    expect(JSON.parse(report) as unknown, report).toMatchObject({ valid: true, bindings: expect.arrayContaining([
      expect.objectContaining({ path: 'roles.supervisor.profile', status: 'confirmed', ownerApproval }),
    ]) as unknown });
    expect(await check(config, 'text')).toContain(`OWNER profile approval: ${ownerApproval}.`);
  };
  await verify('pending');
  recordProfileApproval(config, JSON.stringify(resolvedRoleProfiles(config)), 'OWNER approves configured profiles');
  await verify('approved');
  config.profiles.chosen.effort = 'high';
  await verify('changed');
});
