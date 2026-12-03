import { add, queueState, run, runWithTimers, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { expect, it, vi } from 'vitest';

it('measures every member green-to-merged gap from the production batch JSONL', async () => {
  const { batchTransport } = await import('../fixtures/delivery-batch-fixture.js');
  const { deliverySteps } = await import('../../src/delivery/delivery-step-log.js');
  const { deliveryWaste } = await import('../../src/sensors/delivery-waste.js');
  const observation = await import('../../src/pr/pr-observation.js');
  const leadTime = await import('../../src/sensors/lead-time-facts.js');
  const api = await import('../../src/ci/ci-api.js');
  const fs = await import('node:fs');
  batchTransport(); add(1); add(2); add(3);
  await withQueueRoot(async () => {
    expect((await runWithTimers(() => run())).delivered).toBe(3);
    const root = queueState.config.root;
    const path = `${root}/.state/logs/delivery.jsonl`;
    const rows = deliverySteps(queueState.config);
    expect(rows.filter(row => row.step === 'candidate-green').map(row => row.pr)).toEqual([1, 2, 3]);
    fs.writeFileSync(path, rows.map(row => JSON.stringify(row.step === 'candidate-green'
      ? { ...row, at: '2026-11-16T09:00:00.000Z' } : row)).join('\n') + '\n');
    vi.spyOn(observation, 'githubPages').mockReturnValue([...queueState.issues.entries()].map(([number, issue]) =>
      ({ id: number, html_url: issue.html_url, body: issue.body })));
    vi.spyOn(leadTime, 'leadTimeFacts').mockReturnValue({ pr0: { mergedAt: '2026-11-16T09:01:00Z' },
      pr1: { mergedAt: '2026-11-16T09:03:00Z' }, pr2: { mergedAt: '2026-11-16T09:06:00Z' } });
    vi.spyOn(api, 'ciApi').mockImplementation(request => {
      if (request.includes('/runs?')) return { total_count: 0, workflow_runs: [] };
      throw new Error(request);
    });
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-16T09:10:00Z'));
    expect(deliveryWaste(queueState.config)).toMatchObject({ deliveredPrs: 3,
      medianCandidateGreenToMergedMs: 180000, maxCandidateGreenToMergedMs: 360000 });
  });
});
