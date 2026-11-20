import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { operatingRules } from '../../src/bootstrap/operating-rules.js';
import { parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/fixture.js';
import * as observation from '../../src/pr/pr-observation.js';

beforeEach(() => {
  const mock = vi.spyOn(observation, 'github').mockImplementation(() => { throw new Error('Unexpected issue observation'); });
  onTestFinished(() => mock.mockRestore());
});
const rule = { id: 'temporary', text: 'Follow the recorded protocol', appliesTo: ['coordinator'], until: '#123', source: 'root' };
it('validates rule boundaries, uniqueness and known roles', () => {
  const config = configuration();
  config.operatingRules = [rule];
  expect(parseConfig(config).operatingRules).toEqual([rule]);
  for (const change of [{ text: '' }, { text: 'x'.repeat(301) }, { appliesTo: [] }, { appliesTo: ['missing'] }, { appliesTo: ['coordinator', 'coordinator'] }, { until: '#0' }, { source: '' }]) {
    config.operatingRules = [{ ...rule, ...change }];
    expect(() => parseConfig(config)).toThrow();
  }
  config.operatingRules = [rule, rule];
  expect(() => parseConfig(config)).toThrow('Rule IDs');
});
it('observes local and cross-repository expiry without assuming failed reads expired', () => {
  const project = configuration();
  delete project.operatingRules;
  expect(operatingRules(project, 'coordinator')).toEqual([]);
  project.operatingRules = [rule, { ...rule, id: 'permanent', until: null }, { ...rule, id: 'cross', until: 'other/repo#4' }];
  vi.mocked(observation.github).mockReturnValue({ state: 'closed' });
  expect(operatingRules(project, 'implementer')).toEqual([]);
  expect(operatingRules(project, 'coordinator').map(r => r.state)).toEqual(['expired', 'active', 'expired']);
  expect(observation.github).toHaveBeenCalledWith('repos/other/repo/issues/4');
  vi.mocked(observation.github).mockReturnValue({ state: 'open' });
  expect(operatingRules(project, 'coordinator')[0].state).toBe('active');
  vi.mocked(observation.github).mockImplementation(() => { throw new Error('offline'); });
  expect(operatingRules(project, 'coordinator')[0].state).toBe('unknown');
  delete project.githubReadiness;
  expect(operatingRules(project, 'coordinator')[0].state).toBe('unknown');
});
it('omits expired role rules from JSON, full and compact briefings', async () => {
  const { startupContext } = await import('../../src/bootstrap/bootstrap.js');
  const { renderBriefingDetails: renderBriefing, renderBriefing: compactBriefing } = await import('../../src/bootstrap/render-briefing.js');
  const config = configuration();
  config.operatingRules = [{ ...rule, appliesTo: ['coordinator', 'reviewer'] }];
  vi.mocked(observation.github).mockReturnValue({ state: 'closed' });
  for (const role of ['coordinator', 'reviewer']) {
    const source = startupContext(config, role, 'example');
    expect(JSON.parse(source) as unknown).toHaveProperty('operatingRules', []);
    expect(renderBriefing(source)).not.toContain('temporary');
    expect(compactBriefing(source)).not.toContain('temporary');
  }
});
