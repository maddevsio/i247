import { expect, it, vi } from 'vitest';
import { handover, renderHandover } from '../src/handover.js';
import * as ci from '../src/ci.js';
import { writeFileSync } from 'node:fs';
import { configuration, nativeCiEvidence } from './fixture.js';
import * as observation from '../src/pr-observation.js';
import * as status from '../src/task-status.js';
import { runCli } from '../src/cli.js';
import { stringify } from 'yaml';
import { temporaryDirectory } from './temp-directory.js';
vi.mock('../src/pr-observation.js', async original => ({ ...await original<typeof observation>(), github: vi.fn(), githubPages: vi.fn() }));
vi.spyOn(ci, 'ciSnapshot').mockImplementation(() => nativeCiEvidence());
vi.mock('../src/task-status.js', async original => ({ ...await original<typeof status>(), projectTaskStatus: vi.fn() }));
it('rebuilds open-task inventory with bindings, pending publication and current PR head', () => {
  const config = configuration();
  vi.mocked(observation.githubPages).mockReturnValue([{ number: 1 }, { number: 2, pull_request: {} }]);
  const task = { decisions: [], nativeState: 'open', issue: 1, phase: 'pending', owner: 'implementer-1', thread: 't3-thread://worker', next: 'retry same request', progress: { revision: 'a'.repeat(40), refs: ['https://github.com/maddevsio/project-24-7/pull/17'] }, publication: [{ pr: 12, status: 'superseded' }, { pr: 17, status: 'pending' }] };
  vi.mocked(status.projectTaskStatus).mockReturnValue(task as unknown as ReturnType<typeof status.projectTaskStatus>);
  vi.mocked(observation.github).mockReturnValue({ number: 17, state: 'open', merged: false, head: { sha: 'a'.repeat(40) } });
  const result = handover(config, 'project-24-7', 'coordinator', 'bound');
  expect(result.tasks).toHaveLength(1);
  expect(result.tasks[0].candidate?.number).toBe(17);
  expect(result.tasks[0].pendingPublications).toEqual([{ pr: 17, status: 'pending' }]);
  expect(observation.github).toHaveBeenCalledWith('repos/maddevsio/project-24-7/pulls/17');
  expect(renderHandover(result)).not.toContain('superseded');
  expect(renderHandover(result)).toContain('#17/' + 'a'.repeat(40));
  expect(renderHandover(result)).toContain('t3-thread://worker');
  expect(renderHandover(result)).toContain('summary: ' + result.tasks[0].summary);
  for (const role of ['implementer', 'missing']) expect(() => handover(config, 'project-24-7', role, 'bound')).toThrow('coordinator');
  expect(() => handover(config, 'project-24-7', 'coordinator', ' ')).toThrow('session');
  expect(() => handover(config, 'missing', 'coordinator', 'bound')).toThrow('readiness');
  delete config.projects['project-24-7'].githubReadiness;
  expect(() => handover(config, 'project-24-7', 'coordinator', 'bound')).toThrow('readiness');
});
it('keeps missing candidates unknown and uses recorded PR evidence on restart', () => {
  const config = configuration();
  config.projects['project-24-7'].operatingRules = [{ id: 'permanent', text: 'Use recorded facts', appliesTo: ['coordinator'], until: null, source: 'root' }];
  vi.mocked(observation.githubPages).mockReturnValue([{ number: 1 }]);
  const task = { decisions: [], nativeState: 'open', issue: 1, phase: 'unknown', owner: 'Unassigned', thread: 'unknown', next: 'assign', publication: [{ pr: 12, status: 'superseded' }, { pr: 17, status: 'pending' }], progress: null };
  vi.mocked(status.projectTaskStatus).mockReturnValue(task as unknown as ReturnType<typeof status.projectTaskStatus>);
  expect(renderHandover(handover(config, 'project-24-7', 'coordinator', 'bound'))).toContain('PR/head: unknown');
  expect(renderHandover(handover(config, 'project-24-7', 'coordinator', 'bound'))).toContain('permanent [active]');
  vi.mocked(status.projectTaskStatus).mockReturnValue({ ...task, progress: { revision: 'a'.repeat(40), refs: ['https://example.com', 'https://github.com/maddevsio/project-24-7/pull/17'] } } as unknown as ReturnType<typeof status.projectTaskStatus>);
  expect(handover(config, 'project-24-7', 'coordinator', 'bound').tasks[0].candidate?.number).toBe(17);
});
it('routes CLI text and JSON with strict startup selectors', () => {
  const temp = temporaryDirectory('handover-');
  try {
    const path = temp.path + '/config.yaml'; writeFileSync(path, stringify(configuration()));
    vi.mocked(observation.githubPages).mockReturnValue([]);
    const args = ['handover', '--config', path, '--project', 'project-24-7', '--role', 'coordinator', '--session', 'bound'];
    const write = vi.fn();
    runCli(args, write); expect(write.mock.calls[0][0]).toContain('handover · project-24-7');
    runCli([...args, '--format', 'json'], write); expect(JSON.parse(write.mock.calls[1][0]).tasks).toEqual([]);
    for (const flag of ['--config', '--project', '--role', '--session']) {
      const missing = [...args]; missing.splice(missing.indexOf(flag), 2);
      expect(() => runCli(missing, write)).toThrow('handover requires');
    }
    expect(() => runCli([...args, 'extra'], write)).toThrow('handover requires');
    expect(() => runCli([...args, '--db', 'x'], write)).toThrow('handover requires');
  } finally { temp.remove(); }
});
