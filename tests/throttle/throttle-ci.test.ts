import { nativeGithubFixture } from '../fixtures/native-github-fixture.js';
import { setNativePriority } from '../fixtures/native-fixture.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as observation from '../../src/pr/pr-observation.js';
import * as processOwner from '../../src/github/github-process.js';
import { admitThrottleCi } from '../../src/throttle/throttle-ci.js';
import { dispatchCi } from '../../src/ci/queue-ci.js';
import { withThrottle } from '../../src/throttle/throttle-runtime.js';
import { candidateSha, configuration, nativeCiEvidence } from '../fixtures/fixture.js';
import { throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let config: ReturnType<typeof configuration>;
let initial: ReturnType<typeof ci.ciSnapshot>;
let scenario: ReturnType<typeof throttleScenario>;
beforeEach(() => {
  scenario = throttleScenario(9, true);
  config = scenario.config;
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  initial = { ...nativeCiEvidence(), status: 'no-run', run: null };
  vi.spyOn(observation, 'github').mockReturnValue({ total_count: 0, workflow_runs: [] });
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(initial);
});
afterEach(() => { scenario.close(); });

it('notices occupied narrow CI lanes across restarts', async () => {
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 17, candidateSha, initial); });
  await withThrottle(config, 'example', () => {
    admitThrottleCi(config, 'example', 17, candidateSha, initial);
    expect(() => admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial)).not.toThrow();
  });
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial); });
});

it('retains a retry reservation until a different terminal run is observed', async () => {
  initial = { ...nativeCiEvidence(), status: 'failure' };
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 17, candidateSha, initial); });
  vi.mocked(ci.ciSnapshot).mockReturnValue(initial);
  await withThrottle(config, 'example', () => {
    expect(() => admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial)).not.toThrow();
  });
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), run: { ...nativeCiEvidence().run, id: 43 } });
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial); });
});

it('notices active or incomplete CI occupancy without blocking admission', async () => {
  vi.mocked(observation.github).mockReturnValue({ total_count: 1, workflow_runs: [{ id: 42, head_sha: candidateSha, status: 'queued' }] });
  await withThrottle(config, 'example', () => { expect(() => admitThrottleCi(config, 'example', 17, candidateSha, initial)).not.toThrow(); });
  vi.mocked(observation.github).mockReturnValue({ total_count: 2, workflow_runs: [] });
  await withThrottle(config, 'example', () => { expect(() => admitThrottleCi(config, 'example', 17, candidateSha, initial)).not.toThrow(); });
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('CI occupancy note: count/list mismatch'));

});

it('the shared dispatcher proceeds with a quota stop notice', async () => {
  const execute = vi.spyOn(processOwner, 'githubExec').mockReturnValue('' as never);
  config.projects.example.delivery.queue.stateDirectory = scenario.directory + '/dispatch';
  scenario.collect.mockResolvedValue(throttleSnapshot(4));
  await withThrottle(config, 'example', () => { expect(dispatchCi(config, 'example', 17, candidateSha, 'feature', initial)).toBe(initial); });
  expect(execute).toHaveBeenCalled();
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('proceeding'));
  config.projects.example.capacity.throttle!.providers.codex!.spendCredits = true;
  config.projects.example.capacity.throttle!.github = {};
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 17, candidateSha, initial); });
  expect(observation.github).not.toHaveBeenCalled();
  delete config.projects.example.capacity.throttle;
  admitThrottleCi(config, 'example', 17, candidateSha, initial);
});

it('ordinary dispatch proceeds with priority notices and retains its throttle reservation across restart', async () => {
  config.projects.example.priorities = [{ name: 'critical', ciPrecedence: true }, 'high'];
  config.projects.example.delivery.queue.stateDirectory = scenario.directory + '/dispatch';
  const native = nativeGithubFixture(config.projects.example.githubReadiness!.repository);
  for (const number of [8, 9, 10]) setNativePriority(native.add(number), number === 9 ? 'High' : 'Urgent');
  const pulls = [
    { number: 17, body: 'Closes #9', head: { ref: 'ordinary', sha: 'b'.repeat(40) } },
    { number: 18, body: 'Closes #8', head: { ref: 'critical', sha: candidateSha } },
    { number: 19, body: 'Closes #10', head: { ref: 'peer', sha: 'c'.repeat(40) } },
  ];
  vi.spyOn(observation, 'githubPages').mockImplementation((_endpoint, schema) =>
    pulls.map(value => schema.parse(value)));
  const execute = vi.spyOn(processOwner, 'githubExec').mockImplementation((_command, args, options) => {
    if (!args.includes('graphql')) return '' as never;
    const request = JSON.parse(String(options.input)); return JSON.stringify({ data: native.respond(request.query, request.variables) }) as never;
  });
  const workflows = () => execute.mock.calls.filter(call => call[1][0] === 'workflow');
  const dispatch = (pr: number, sha: string, ref: string) => withThrottle(config, 'example', () => dispatchCi(config, 'example', pr, sha, ref, initial));
  const note = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(await dispatch(17, 'b'.repeat(40), 'ordinary')).toBe(initial);
  expect(note).toHaveBeenCalledWith('critical #8 has no current run; consider it first\n');
  expect(workflows()).toHaveLength(1);
  expect(workflows()[0][1]).toEqual(expect.arrayContaining(['workflow', 'run', '--ref', 'ordinary']));
  expect(await dispatch(18, candidateSha, 'critical')).toBe(initial);
  expect(workflows()[1][1]).toEqual(expect.arrayContaining(['workflow', 'run', '--ref', 'critical']));
  expect(await dispatch(19, 'c'.repeat(40), 'peer')).toBe(initial);
  expect(workflows()).toHaveLength(3);
  expect(note).toHaveBeenCalledWith(expect.stringContaining('CI lane occupied or dispatch outcome uncertain; proceeding'));

});
