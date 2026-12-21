import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { registerBinding } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { profileApprovalPlan, readProfileApprovalState, recordProfileApproval, resolvedRoleProfiles } from '../../src/state/owner-profiles.js';
import { resumeOwnerStop } from '../../src/state/resume.js';
import { startupFixture } from '../fixtures/onboarding/startup.js';

it('requires the exact initial profile map and records changed bootstrap profiles independently of resume', () => {
  const { config, remove } = startupFixture(false);
  const value = () => JSON.stringify(resolvedRoleProfiles(config));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
  try {
    expect(() => recordProfileApproval(config, value(), 'OWNER approval')).toThrow('Initialize installation state');
    coreStore(config).initialize();
    resumeOwnerStop(config, 'owner-resume:target', 'Go ahead with bootstrap');
    const plan = () => profileApprovalPlan(config, readProfileApprovalState(config));
    expect(plan()).toMatchObject({ required: true, changes: [{ role: 'dispatcher', approved: null }] });
    expect(() => recordProfileApproval(config, '{}', 'OWNER approval')).toThrow('exact current');
    expect(() => recordProfileApproval(config, value(), ' ')).toThrow('explicit OWNER instruction');
    expect(recordProfileApproval(config, value(), 'OWNER approves high')).toMatchObject({
      recordedAt: '2026-12-21T12:00:00.000Z', source: 'OWNER approves high',
    });
    expect(plan()).toMatchObject({ required: false, changes: [] });
    config.roles.reviewer = { ...config.roles.dispatcher };
    recordProfileApproval(config, value(), 'OWNER approves adding a reviewer');
    delete config.roles.reviewer;
    expect(plan()).toMatchObject({ required: true, changes: [{ role: 'reviewer', current: null }] });
    recordProfileApproval(config, value(), 'OWNER approves removing the reviewer');
    config.roles.dispatcher.profile = 'renamed';
    config.profiles.renamed = config.profiles.worker;
    expect(plan().required).toBe(false);

    config.profiles.worker.effort = 'xhigh';
    expect(plan()).toMatchObject({ required: true, changes: [{
      role: 'dispatcher', approved: { effort: 'high' }, current: { effort: 'xhigh' },
    }] });
    expect(plan().command).toContain('i247 state approve-profiles');
    recordProfileApproval(config, value(), 'OWNER approves xhigh');
    expect(plan().required).toBe(false);
  } finally {
    vi.useRealTimers();
    remove();
  }
});

it('leaves a legacy installation without an approval record until the owner opts in', () => {
  const { config, remove } = startupFixture();
  try {
    coreStore(config).update((state, save) => {
      delete state!.ownerProfiles;
      save(state!);
    });
    expect(readProfileApprovalState(config)?.ownerProfiles).toBeUndefined();
    expect(profileApprovalPlan(config, undefined).required).toBe(false);
    recordProfileApproval(config, JSON.stringify(resolvedRoleProfiles(config)), 'OWNER approves working profile');
    expect(readProfileApprovalState(config)?.ownerProfiles?.approval?.assignments).toEqual(resolvedRoleProfiles(config));
    writeFileSync(join(coreStore(config).directory, 'state.json'), '{broken');
    expect(readProfileApprovalState(config)?.ownerProfiles).toBeUndefined();
  } finally {
    remove();
  }
});

it('uses managed standalone binding receipts and excludes task-scoped actors from bootstrap completion', () => {
  const { config, remove } = startupFixture(false);
  try {
    coreStore(config).initialize();
    config.roles.worker = { ...config.roles.dispatcher };
    config.topology = { ...config.topology, actors: {
      ...config.topology.actors, worker: { placement: 'delegate', parent: 'dispatcher' },
    } };
    registerBinding(config, 'dispatcher', 'first-standing-chat', 'Verified initial host receipt');
    expect(profileApprovalPlan(config, readProfileApprovalState(config)).required).toBe(false);
  } finally {
    remove();
  }
});
