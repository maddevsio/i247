import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as ci from '../src/ci.js';
import * as observation from '../src/pr-observation.js';
import * as processOwner from '../src/github-process.js';
import { admitThrottleCi } from '../src/throttle-ci.js';
import { dispatchCi } from '../src/queue-ci.js';
import { withThrottle } from '../src/throttle-runtime.js';
import { candidateSha, configuration, nativeCiEvidence } from './fixture.js';
import { throttleScenario, throttleSnapshot } from './throttle-fixture.js';

let config: ReturnType<typeof configuration>;
let initial: ReturnType<typeof ci.ciSnapshot>;
let scenario: ReturnType<typeof throttleScenario>;
beforeEach(() => {
  scenario = throttleScenario();
  config = scenario.config;
  initial = { ...nativeCiEvidence(), status: 'no-run', run: null };
  vi.spyOn(observation, 'github').mockReturnValue({ total_count: 0, workflow_runs: [] });
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(initial);
});
afterEach(() => { scenario.close(); });

it('reserves the narrow CI lane across restarts and keeps uncertain dispatches occupied', async () => {
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 17, candidateSha, initial); });
  await withThrottle(config, 'example', () => {
    admitThrottleCi(config, 'example', 17, candidateSha, initial);
    expect(() => admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial)).toThrow('outcome uncertain');
  });
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial); });
});

it('retains a retry reservation until a different terminal run is observed', async () => {
  initial = { ...nativeCiEvidence(), status: 'failure' };
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 17, candidateSha, initial); });
  vi.mocked(ci.ciSnapshot).mockReturnValue(initial);
  await withThrottle(config, 'example', () => {
    expect(() => admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial)).toThrow('uncertain');
  });
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), run: { ...nativeCiEvidence().run, id: 43 } });
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 18, 'b'.repeat(40), initial); });
});

it('refuses active or incomplete CI occupancy and never creates a new reservation from it', async () => {
  vi.mocked(observation.github).mockReturnValue({ total_count: 1, workflow_runs: [{ id: 42, head_sha: candidateSha, status: 'queued' }] });
  await withThrottle(config, 'example', () => { expect(() => admitThrottleCi(config, 'example', 17, candidateSha, initial)).toThrow('lane occupied'); });
  vi.mocked(observation.github).mockReturnValue({ total_count: 2, workflow_runs: [] });
  await withThrottle(config, 'example', () => { expect(() => admitThrottleCi(config, 'example', 17, candidateSha, initial)).toThrow('incomplete'); });
});

it('the shared dispatcher refuses stop before workflow dispatch; spendCredits leaves the policy gate open', async () => {
  const execute = vi.spyOn(processOwner, 'githubExec');
  scenario.collect.mockResolvedValue(throttleSnapshot(4));
  await withThrottle(config, 'example', () => { expect(() => dispatchCi(config, 'example', 17, candidateSha, 'feature', initial)).toThrow('stop'); });
  expect(execute).not.toHaveBeenCalled();
  config.projects.example.capacity.throttle!.providers.codex!.spendCredits = true;
  await withThrottle(config, 'example', () => { admitThrottleCi(config, 'example', 17, candidateSha, initial); });
  expect(observation.github).not.toHaveBeenCalled();
  delete config.projects.example.capacity.throttle;
  admitThrottleCi(config, 'example', 17, candidateSha, initial);
});

it('priority refusal creates no throttle reservation; a higher-priority dispatch can proceed after restart', async () => {
  config.projects.example.priorities = [{ name: 'critical', ciPrecedence: true }, 'high'];
  config.projects.example.deliveryQueue.stateDirectory = scenario.directory + '/dispatch';
  const issues = [8, 9, 10].map(number => ({ number, labels: [{ name: number === 9 ? 'priority:high' : 'priority:critical' }] }));
  const pulls = [
    { number: 17, body: 'Closes #9', head: { ref: 'ordinary', sha: 'b'.repeat(40) } },
    { number: 18, body: 'Closes #8', head: { ref: 'critical', sha: candidateSha } },
    { number: 19, body: 'Closes #10', head: { ref: 'peer', sha: 'c'.repeat(40) } },
  ];
  vi.spyOn(observation, 'githubPages').mockImplementation((endpoint, schema) =>
    (endpoint.includes('/issues?') ? issues : pulls).map(value => schema.parse(value)));
  const execute = vi.spyOn(processOwner, 'githubExec').mockReturnValue('' as never);
  await withThrottle(config, 'example', () => {
    expect(() => dispatchCi(config, 'example', 17, 'b'.repeat(40), 'ordinary', initial)).toThrow('CI for #8 first');
  });
  expect(execute).not.toHaveBeenCalled();
  await withThrottle(config, 'example', () => {
    expect(dispatchCi(config, 'example', 18, candidateSha, 'critical', initial)).toBe(initial);
  });
  expect(execute).toHaveBeenCalledExactlyOnceWith('gh', expect.arrayContaining(['workflow', 'run', '--ref', 'critical']), expect.anything());
  await withThrottle(config, 'example', () => {
    expect(() => dispatchCi(config, 'example', 19, 'c'.repeat(40), 'peer', initial)).toThrow('dispatch outcome uncertain');
  });
  expect(execute).toHaveBeenCalledTimes(1);
});
