import { expect, it, onTestFinished, vi } from 'vitest';
import { loadConfig } from '../../src/config/config-file.js';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { resolve } from 'node:path';
import * as github from '../../src/github/github-process.js';

it('resolves every candidate role and ordered alternative to the exact requested launch profile', () => {
  const transport = vi.spyOn(github, 'githubExec').mockImplementation(() => { throw new Error('Unexpected GitHub access'); });
  onTestFinished(() => transport.mockRestore());
  const path = resolve('i247.yaml');
  const config = loadConfig(path);
  const profiles: typeof config.profiles = {
    'gpt-6-1-terra-high-default': { provider: 'codex', model: 'gpt-6.1-terra', effort: 'high', options: { serviceTier: 'default' } },
    'gpt-6-2-sol-low-priority': { provider: 'codex', model: 'gpt-6.2-sol', effort: 'low', options: { serviceTier: 'priority' } },
    'gpt-6-2-sol-medium-default': { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium', options: { serviceTier: 'default' } },
    'gpt-6-2-sol-medium': { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
    'deepseek-v4-1-flash': { provider: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' },
    'deepseek-v4-pro': { provider: 'opencode', model: 'opencode-go/deepseek-v4-pro' },
  };
  expect(config.profiles).toEqual(profiles);
  const roles: Record<string, string> = {
    supervisor: 'gpt-6-2-sol-low-priority', coordinator: 'gpt-6-2-sol-low-priority',
    implementer: 'gpt-6-2-sol-medium-default', reviewer: 'gpt-6-2-sol-medium-default', acceptor: 'gpt-6-2-sol-medium-default',
  };
  expect(Object.keys(config.roles)).toEqual(Object.keys(roles));
  for (const [role, profile] of Object.entries(roles)) {
    expect(config.roles[role].profile).toBe(profile);
    const context = readStartupBriefing(startupContext(config, role, config.id, path, undefined, false));
    expect(context.profile).toEqual({ id: profile, ...profiles[profile] });
    for (const launch of context.launch) {
      expect(launch).toMatchObject({ profile: roles[launch.role], ...profiles[roles[launch.role]] });
      expect(Object.hasOwn(launch, 'options')).toBe(Object.hasOwn(profiles[roles[launch.role]], 'options'));
    }
  }
  expect(config.roles.implementer.candidates).toEqual(['deepseek-v4-1-flash', 'deepseek-v4-pro']);
});
