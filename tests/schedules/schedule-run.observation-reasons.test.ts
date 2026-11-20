import type { SendDriver } from '../../src/schedules/schedule-driver.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';

vi.mock('node:child_process', { spy: true });

it('renders an unavailable cause and stays quiet on reason-only drift', async () => {
  const { config, directory } = scheduleFixture('changed');
  const read = vi.mocked(execFileSync);
  const send = vi.fn<SendDriver['send']>();
  const store = scheduleStore(config.root);
  const pass = (time: number) => runSchedules(config, config.id, false, { now: () => time, driver: { send } });
  try {
    read.mockImplementationOnce(() => { throw Object.assign(new Error('private source output'), { status: 2 }); });
    await pass(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.every(([message]) => message.message.includes('load: unavailable (Sensor source execution failed)'))).toBe(true);
    const data = Object.values(store.read()).map(receipt => receipt.data);
    expect(data).toEqual(Array(2).fill('load: unavailable · act-now=unknown\n'));

    read.mockImplementationOnce(() => { throw Object.assign(new Error('private source output'), { code: 'ENOBUFS' }); });
    expect((await pass(10000)).messages).toEqual([]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(Object.values(store.read()).map(receipt => receipt.data)).toEqual(data);
  } finally { read.mockRestore(); directory.remove(); }
});
