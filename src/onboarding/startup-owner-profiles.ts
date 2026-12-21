import type { FactoryConfig } from '../config/config.js';
import type { CoreState } from '../config/state/schema.js';
import { profileApprovalPlan } from '../state/owner-profiles.js';
import type { StartupStep } from './start.js';

export function startupOwnerProfiles(config: FactoryConfig, record: CoreState['ownerProfiles']): StartupStep | undefined {
  const plan = profileApprovalPlan(config, record);
  if (!plan.required) return undefined;
  const profiles = Object.entries(plan.assignments).map(([role, profile]) => `${role}: ${JSON.stringify(profile)}`);
  const changes = record?.approval ? plan.changes.map(({ role, approved, current }) =>
    `${role}: approved ${JSON.stringify(approved)}; current ${JSON.stringify(current)}`) : [];
  return {
    step: 'owner-profiles',
    checked: ['Role profiles are not approved by the OWNER.', ...profiles, ...changes].join('\n'),
    next: `Show these profiles to the OWNER and record the answer with: ${plan.command}`,
    prompt: 'Do you approve these exact role profiles for this installation?',
  };
}
