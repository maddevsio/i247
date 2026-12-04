import type { SendDriver } from '../../src/schedules/schedule-driver.js';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { sessionAlias } from '../../src/bootstrap/session-alias.js';
import { notify } from '../../src/notifications/notify.js';
import * as observation from '../../src/pr/pr-observation.js';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';
import * as fixtures from '../fixtures/github-fixture.js';
import { notificationFixture } from '../fixtures/notification-fixture.js';

beforeEach(() => {
  const mock = vi.spyOn(observation, 'githubPages').mockImplementation(() => { throw new Error('Unexpected issue inventory'); });
  onTestFinished(() => mock.mockRestore());
});


function issue(number = 8, role = 'implementer', sessionId = 'trusted-session') {
  const state = fixtures.canonicalState(number);
  Object.assign(state.assignment!, { role, sessionId, owner: `${role}-${number}-c2-3`, workCycle: 2 });
  return { state, row: () => ({ number, html_url: state.issue, body: fixtures.canonicalText }) };
}

it('renders the trusted assignment cycle/replacement tag and configured name through the owning notify function', async () => {
  const { config } = notificationFixture();
  config.roles.coordinator.human = 'inform';
  const assigned = issue(8, 'coordinator');
  issueInstallation(config).seed(assigned.state, fixtures.canonicalText);
  vi.mocked(observation.githubPages).mockReturnValue([assigned.row()]);
  const driver = { send: vi.fn<SendDriver['send']>() };
  await notify(config, 'example', 'coordinator', 'trusted-session', 'Attention', driver);
  expect(driver.send.mock.calls[0][0].message).toBe('coordinator-8-c2-3 Attention');
  vi.mocked(observation.githubPages).mockReturnValue([]);
  await notify(config, 'example', 'coordinator', 'global-coordinator', 'Fallback', driver);
  expect(driver.send.mock.calls[1][0].message).toBe('coordinator Fallback');
  await notify(config, 'example', 'supervisor', 'global-supervisor', 'Operator', driver);
  expect(driver.send.mock.calls[2][0].message).toBe('supervisor Operator');
  expect(observation.githubPages).toHaveBeenCalledWith('repos/maddevsio/i247/issues?state=open', expect.anything());
});

it('matches active decision assignments and ignores PRs, unassigned issues, released and foreign role/session records', () => {
  const { config } = notificationFixture();
  const assigned = issue();
  assigned.state.decisionAssignments = [{ ...assigned.state.assignment!, id: 'review', role: 'reviewer', owner: 'reviewer-8-c2-3', sessionId: 'review-session' }];
  const released = issue(9, 'reviewer', 'review-session');
  released.state.assignment!.active = false;
  const foreign = issue(10, 'reviewer', 'other-session');
  const installation = issueInstallation(config);
  for (const entry of [assigned, released, foreign]) installation.seed(entry.state, fixtures.canonicalText);
  vi.mocked(observation.githubPages).mockReturnValue([
    { ...assigned.row(), pull_request: {} }, { number: 1, html_url: 'https://github.com/maddevsio/i247/issues/1', body: null },
    released.row(), foreign.row(), assigned.row(),
  ]);
  expect(sessionAlias(config, 'reviewer', 'review-session')).toBe('reviewer-8-c2-3');
});

it('uses the same configured no-task label as briefing and supports projects without a GitHub contract', () => {
  const { config } = notificationFixture();
  config.roles.coordinator.alias = 'ONCALL';
  vi.mocked(observation.githubPages).mockReturnValue([]);
  expect(sessionAlias(config, 'coordinator', 'unassigned')).toBe('ONCALL');
  delete config.githubReadiness;
  vi.mocked(observation.githubPages).mockClear();
  expect(sessionAlias(config, 'coordinator', 'unassigned')).toBe('ONCALL');
  expect(observation.githubPages).not.toHaveBeenCalled();
});

it('refuses an ambiguous sending session rather than choosing another task identity', () => {
  const { config } = notificationFixture();
  const entries = [issue(), issue(9)];
  const installation = issueInstallation(config);
  for (const entry of entries) installation.seed(entry.state, fixtures.canonicalText);
  vi.mocked(observation.githubPages).mockReturnValue(entries.map(entry => entry.row()));
  expect(() => sessionAlias(config, 'implementer', 'trusted-session')).toThrow('Multiple active assignments');
});
