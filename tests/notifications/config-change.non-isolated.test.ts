import { afterEach, expect, it, vi } from 'vitest';
import * as driver from '../../src/schedules/schedule-driver.js';
import { applicationScenario } from '../fixtures/configuration/config-application.js';
import { announceConfiguration } from '../../src/notifications/config-change.js';
import { reconcileApplication } from '../../src/config/config-application.js';

afterEach(vi.restoreAllMocks);

it('persists unavailable/uncertain recipients, retries the same revision, and skips confirmed queues', () => {
  const s = applicationScenario();
  const send = vi.fn<ReturnType<typeof driver.t3CliDriver>['send']>().mockImplementationOnce(() => { throw new Error('secret transport output'); });
  vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  const first = s.apply();
  expect(first.announcement.status).toBe('pending');
  expect(JSON.stringify(first)).not.toContain('secret');
  expect(s.apply()).toMatchObject({ revision: first.revision, announcement: { status: 'queued' } });
  s.apply(); expect(send).toHaveBeenCalledTimes(2);
  delete s.config.scheduling; s.persist();
  expect(s.apply().announcement.status).toBe('pending');
  const state = reconcileApplication(s.config);
  announceConfiguration(s.config, 'example', state, vi.fn());
  expect(state.pending).toHaveLength(1);
});

it('recovers a missing configured session without broadcasting to other roles', () => {
  const s = applicationScenario();
  s.config.scheduling!.threads = {};
  s.persist();
  const send = vi.fn<ReturnType<typeof driver.t3CliDriver>['send']>(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  const pending = s.apply();
  expect(pending.announcement).toMatchObject({ status: 'pending', pending: [{ role: 'coordinator', threadId: null }] });
  expect(send).not.toHaveBeenCalled();
  s.config.scheduling!.threads = { coordinator: 'recovered', implementer: 'unaffected' }; s.persist();
  expect(s.apply()).toMatchObject({ revision: pending.revision, announcement: { status: 'queued' } });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].threadId).toBe('recovered');
});
