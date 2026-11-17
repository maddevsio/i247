import { expect, it } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { resetState } from '../../src/state/state-maintenance.js';

it('registers its actual process at loop startup and releases the existing schedule lock on signal', async () => {
  const s = stateInstallation(); s.store.initialize();
  s.config.scheduling = { command: ['unused'], alias: 'controlled', threads: {}, schedules: {} };
  s.store.update((state, save) => { state!.recovery.status = 'operator-reconciled'; save(state!); });
  const result = await loopSchedules(s.config, 'consumer', () => {
    expect(s.store.read()?.guards['schedule-loop'].pid).toBe(process.pid);
    expect(s.store.read()?.recovery.status).toBe('unknown');
    expect(() => resetState(s.config, 'all', 'destroy:consumer:all')).toThrow('Active writer');
    process.emit('SIGTERM');
  });
  expect(result).toBeUndefined();
  expect(s.store.read()?.guards['schedule-loop'].pid).toBe(process.pid);
});
