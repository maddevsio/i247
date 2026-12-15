import { expect, it, vi } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { observeScheduleLoop, scheduleLoopReporter } from '../../src/schedules/schedule-loop-observation.js';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import * as processes from '../../src/platform/process-instance.js';

vi.mock('../../src/platform/process-instance.js', { spy: true });

it('keeps foreign installation and reused PID evidence out of status', () => {
  const { config } = scheduleInstallation();
  const release = schedulerOwnership(config, true, false);
  try {
    const report = scheduleLoopReporter(config, undefined, false)!;
    expect(observeScheduleLoop(config)?.pid).toBe(process.pid);
    expect(observeScheduleLoop({ ...config, id: 'foreign' })).toBeUndefined();
    expect(observeScheduleLoop({ ...config, state: { ...config.state, directory: 'other' } })).toBeUndefined();
    const path = join(config.root, '.state/schedule-loop-observation.json');
    writeFileSync(path, readFileSync(path, 'utf8').replace(/"instance":"[^"]+"/, '"instance":"reused-pid"'));
    expect(observeScheduleLoop(config)).toBeUndefined();
    vi.mocked(processes.processInstance).mockReturnValueOnce({ state: 'unknown' });
    expect(scheduleLoopReporter(config, undefined, false)).toBeUndefined();
    report.close();
  } finally { release(); }
});

it('logs an unavailable observation write while allowing the active scheduler to proceed', () => {
  const { config } = scheduleInstallation();
  const release = schedulerOwnership(config, true, false);
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    mkdirSync(join(config.root, '.state/schedule-loop-observation.json.tmp'));
    const report = scheduleLoopReporter(config, undefined, false)!;
    report.succeeded();
    expect(log).toHaveBeenCalledTimes(2);
    expect(observeScheduleLoop(config)).toBeUndefined();
    report.close();
  } finally { log.mockRestore(); release(); }
});
