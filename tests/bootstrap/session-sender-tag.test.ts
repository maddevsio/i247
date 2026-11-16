import { expect, it, vi } from 'vitest';
import { sessionSenderTag } from '../../src/bootstrap/session-sender-tag.js';
import { notify } from '../../src/notifications/notify.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as githubBody from '../../src/publication/github-body.js';
import * as fixtures from '../fixtures/github-fixture.js';
import { notificationFixture } from '../fixtures/notification-fixture.js';

vi.mock('../../src/pr/pr-observation.js', async original => ({ ...await original<typeof observation>(), githubPages: vi.fn() }));

function issue(number = 8, role = 'implementer', sessionId = 'trusted-session') {
  const state = fixtures.canonicalState(number);
  Object.assign(state.assignment!, { role, sessionId, owner: `${role}-${number}-c2-3`, workCycle: 2 });
  return { state, row: () => ({ number, html_url: state.issue, body: githubBody.replaceBodyState(fixtures.canonicalText, state) }) };
}

it('renders the trusted assignment cycle/replacement tag and configured name through the owning notify function', async () => {
  const { config } = notificationFixture();
  config.roles.coordinator.human = 'inform';
  const assigned = issue(8, 'coordinator');
  vi.mocked(observation.githubPages).mockReturnValue([assigned.row()]);
  const driver = { send: vi.fn() };
  await notify(config, 'example', 'coordinator', 'trusted-session', 'Attention', driver);
  expect(driver.send.mock.calls[0][0].message).toBe('CRD-8-c2-3 Attention');
  config.projects.example.senderNames = { 'coordinator-8-c2-3': 'Ada' };
  await notify(config, 'example', 'coordinator', 'trusted-session', 'Again', driver);
  expect(driver.send.mock.calls[1][0].message).toBe('Ada Again');
  vi.mocked(observation.githubPages).mockReturnValue([]);
  await notify(config, 'example', 'coordinator', 'global-coordinator', 'Fallback', driver);
  expect(driver.send.mock.calls[2][0].message).toBe('CRD Fallback');
  await notify(config, 'example', 'supervisor', 'global-supervisor', 'Operator', driver);
  expect(driver.send.mock.calls[3][0].message).toBe('SUPER Operator');
  expect(observation.githubPages).toHaveBeenCalledWith('repos/maddevsio/i247/issues?state=open', expect.anything());
});

it('matches active decision assignments and ignores PRs, unassigned issues, released and foreign role/session records', () => {
  const { config } = notificationFixture();
  const assigned = issue();
  assigned.state.decisionAssignments = [{ ...assigned.state.assignment!, id: 'review', role: 'reviewer', owner: 'reviewer-8-c2-3', sessionId: 'review-session' }];
  const released = issue(9, 'reviewer', 'review-session');
  released.state.assignment!.active = false;
  const foreign = issue(10, 'reviewer', 'other-session');
  vi.mocked(observation.githubPages).mockReturnValue([
    { ...assigned.row(), pull_request: {} }, { number: 1, html_url: 'https://github.com/maddevsio/i247/issues/1', body: null },
    released.row(), foreign.row(), assigned.row(),
  ]);
  expect(sessionSenderTag(config, 'example', 'reviewer', 'review-session')).toBe('REV-8-c2-3');
});

it('uses the same configured no-task label as briefing and supports projects without a GitHub contract', () => {
  const { config } = notificationFixture();
  config.roles.coordinator.senderTag = 'ONCALL';
  vi.mocked(observation.githubPages).mockReturnValue([]);
  expect(sessionSenderTag(config, 'example', 'coordinator', 'unassigned')).toBe('ONCALL');
  delete config.projects.example.githubReadiness;
  vi.mocked(observation.githubPages).mockClear();
  expect(sessionSenderTag(config, 'example', 'coordinator', 'unassigned')).toBe('ONCALL');
  expect(observation.githubPages).not.toHaveBeenCalled();
});

it('refuses an ambiguous sending session rather than choosing another task identity', () => {
  const { config } = notificationFixture();
  vi.mocked(observation.githubPages).mockReturnValue([issue().row(), issue(9).row()]);
  expect(() => sessionSenderTag(config, 'example', 'implementer', 'trusted-session')).toThrow('Multiple active assignments');
});
