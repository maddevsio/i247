import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';

it('admits exactly one scheduler after confirmed exit and lock release', async () => {
  const s = scheduleInstallation();
  const source = pathToFileURL(resolve('src/schedules/schedule-ownership.ts')).href;
  const code = `import { schedulerOwnership } from ${JSON.stringify(source)};
    let lease;
    try {
      lease = schedulerOwnership(JSON.parse(process.argv[1]), true);
      process.send({ kind: lease.kind, pid: process.pid });
      if (lease.kind === 'owned') process.once('message', () => { lease.release(); process.disconnect(); });
      else process.disconnect();
    } catch (error) { process.send({ kind: 'refused', detail: String(error) }); process.disconnect(); }`;
  const launch = async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, JSON.stringify(s.config)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const ended = once(child, 'exit');
    const [message] = await once(child, 'message') as [{ kind: string; pid: number; detail?: string }];
    return { child, message, ended };
  };
  const predecessor = await launch();
  expect(predecessor.message.kind).toBe('owned');
  predecessor.child.send('release');
  await predecessor.ended;
  expect(existsSync(s.config.root + '/.state/schedule.lock')).toBe(false);
  const children = await Promise.all([launch(), launch()]);
  try {
    const owners = children.filter(row => row.message.kind === 'owned');
    expect(owners).toHaveLength(1);
    expect(schedulerOwnership(s.config, true)).toEqual({ kind: 'reused', pid: owners[0].message.pid,
      instance: asymmetric.any(String), installation: s.store.read()!.installation.id, backend: 'i247' });
    for (const row of children.filter(row => row.message.kind !== 'owned')) {
      expect(['reused', 'refused']).toContain(row.message.kind);
      if (row.message.kind === 'refused') expect(row.message.detail).toContain('admission busy');
    }
  } finally {
    for (const row of children) if (row.message.kind === 'owned') row.child.send('release');
    await Promise.all(children.map(row => row.ended));
  }
}, 20000);
