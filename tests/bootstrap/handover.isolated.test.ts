import { expect, it, vi } from 'vitest';
import { handover, renderHandover } from '../../src/bootstrap/handover.js';
import * as ci from '../../src/ci/ci.js';
import { writeFileSync } from 'node:fs';
import { configuration, nativeCiEvidence } from '../fixtures/fixture.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as status from '../../src/task/task-status.js';
import { runCli } from '../../src/cli/cli.js';
import { stringify } from 'yaml';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
vi.mock('../../src/pr/pr-observation.js', async original => ({ ...await original<typeof observation>(), github: vi.fn(), githubPages: vi.fn() }));
vi.spyOn(ci, 'ciSnapshot').mockImplementation(() => nativeCiEvidence());
vi.mock('../../src/task/task-status.js', async original => ({ ...await original<typeof status>(), projectTaskStatus: vi.fn() }));
it.each(['i247', 'project-24-7'])('rebuilds open-task inventory with %s evidence, bindings and current PR head', repository => {
  const config = configuration();
  config.handover = { driver: 'github', issue: 99 };
  vi.mocked(observation.githubPages).mockReturnValue([{ number: 1 }, { number: 2, pull_request: {} }, { number: 99 }]);
  const task = { decisions: [], nativeState: 'open', issue: 1, phase: 'pending', owner: 'implementer-1', thread: 't3-thread://worker', next: 'retry same request', progress: { revision: 'a'.repeat(40), refs: [`https://github.com/maddevsio/${repository}/pull/17`] }, publication: [{ pr: 12, status: 'superseded' }, { pr: 17, status: 'pending' }] };
  vi.mocked(status.projectTaskStatus).mockReturnValue(task as unknown as ReturnType<typeof status.projectTaskStatus>);
  vi.mocked(observation.github).mockReturnValue({ number: 17, state: 'open', merged: false, head: { sha: 'a'.repeat(40) } });
  const result = handover(config, 'example', 'coordinator', 'bound', true);
  expect(result.tasks).toHaveLength(1);
  expect(result.tasks[0].candidate?.number).toBe(17);
  expect(result.tasks[0].pendingPublications).toEqual([{ pr: 17, status: 'pending' }]);
  expect(observation.github).toHaveBeenCalledWith('repos/maddevsio/i247/pulls/17');
  expect(renderHandover(result)).not.toContain('superseded');
  expect(renderHandover(result)).toContain('#17/' + 'a'.repeat(40));
  expect(renderHandover(result)).toContain('t3-thread://worker');
  expect(renderHandover(result)).toContain('summary: ' + result.tasks[0].summary);
  expect(handover(config, 'example', 'implementer', 'bound').kind).toBe('handover');
  expect(() => handover(config, 'example', 'missing', 'bound')).toThrow('configured role');
  expect(() => handover(config, 'example', 'coordinator', ' ')).toThrow('session');
  expect(() => handover(config, 'missing', 'coordinator', 'bound', true)).toThrow('identity mismatch');
  delete config.githubReadiness;
  expect(() => handover(config, 'example', 'coordinator', 'bound', true)).toThrow('readiness');
});
it('keeps missing candidates unknown and uses recorded PR evidence on restart', () => {
  const config = configuration();
  config.operatingRules = [{ id: 'permanent', text: 'Use recorded facts', appliesTo: ['coordinator'], until: null, source: 'root' }];
  vi.mocked(observation.githubPages).mockReturnValue([{ number: 1 }]);
  const task = { decisions: [], nativeState: 'open', issue: 1, phase: 'unknown', owner: 'Unassigned', thread: 'unknown', next: 'assign', publication: [{ pr: 12, status: 'superseded' }, { pr: 17, status: 'pending' }], progress: null };
  vi.mocked(status.projectTaskStatus).mockReturnValue(task as unknown as ReturnType<typeof status.projectTaskStatus>);
  expect(renderHandover(handover(config, 'example', 'coordinator', 'bound', true))).toContain('PR/head: unknown');
  expect(renderHandover(handover(config, 'example', 'coordinator', 'bound', true))).toContain('permanent [active]');
  vi.mocked(status.projectTaskStatus).mockReturnValue({ ...task, progress: { revision: 'a'.repeat(40), refs: ['https://example.com', 'https://github.com/maddevsio/i247/pull/17'] } } as unknown as ReturnType<typeof status.projectTaskStatus>);
  expect(handover(config, 'example', 'coordinator', 'bound', true).tasks[0].candidate?.number).toBe(17);
  vi.mocked(status.projectTaskStatus).mockReturnValue({ ...task, progress: { revision: 'a'.repeat(40), refs: ['https://github.com/other/project-24-7/pull/17'] } } as unknown as ReturnType<typeof status.projectTaskStatus>);
  vi.mocked(observation.github).mockClear();
  expect(handover(config, 'example', 'coordinator', 'bound', true).tasks[0].candidate).toBeNull();
  expect(observation.github).not.toHaveBeenCalled();
});
it('routes CLI text and JSON with strict startup selectors', async () => {
  const temp = temporaryDirectory('handover-');
  try {
    const config = configuration(); delete config.handover;
    const path = temp.path + '/config.yaml'; writeFileSync(path, stringify(config));
    vi.mocked(observation.githubPages).mockReturnValue([]);
    const args = ['handover', '--config', path, '--role', 'coordinator', '--session', 'bound'];
    const write = vi.fn<(text: string) => void>();
    await runCli(args, write); expect(write.mock.calls[0][0]).toContain('handover · example');
    await runCli([...args, '--format', 'json'], write); expect(JSON.parse(write.mock.calls[1][0]) as unknown).toHaveProperty('tasks', []);
    expect(write.mock.calls[0][0]).toContain('i247 board');
    vi.mocked(observation.githubPages).mockClear();
    await runCli([...args, '--inventory'], write);
    expect(observation.githubPages).toHaveBeenCalledWith(expect.stringContaining('/issues?state=open'), expect.anything());
    config.handover = { driver: 'github', issue: 99 }; writeFileSync(path, stringify(config));
    await runCli([...args, '--inventory', '--format', 'json'], write);
    expect(JSON.parse(write.mock.lastCall![0])).toMatchObject({ checkpointState: 'unknown', records: [] });
    expect(observation.githubPages).not.toHaveBeenCalledWith(expect.stringContaining('/comments'), expect.anything());
    delete config.githubReadiness; writeFileSync(path, stringify(config));
    expect(() => runCli([...args, '--inventory'], write)).toThrow('readiness');
    for (const flag of ['--config', '--role', '--session']) {
      const missing = [...args]; missing.splice(missing.indexOf(flag), 2);
      expect(() => runCli(missing, write)).toThrow('handover requires');
    }
    expect(() => runCli([...args, 'extra'], write)).toThrow('handover requires');
    expect(() => runCli([...args, '--summary', 'x'], write)).toThrow('handover requires');
  } finally { temp.remove(); }
});
