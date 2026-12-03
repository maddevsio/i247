import { z } from 'zod';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { fixtureConfigFile, candidateSha, nativeCiEvidence } from '../fixtures/fixture.js';
import * as child from 'node:child_process';
import * as boardCi from '../../src/board/board-ci.js';
import { graphqlHead } from '../fixtures/board-graphql-fixture.js';
import { projectBoard } from '../../src/board/board.js';

const properties = z.record(z.string(), z.unknown());
const graphqlResult = z.looseObject({ data: z.looseObject({ repository: properties.optional() }) });
const sensorResult = z.object({ sensors: z.array(z.object({ data: properties })) });

it('binds board and coordinator/worker briefings to actual GraphQL transport and query cost', async () => {
  const file = fixtureConfigFile();
  try {
    assertBudget('empty board', () => projectBoard(boardState.config, 'example'));
    for (const [role, scenario] of [['coordinator', 'coordinator briefing'], ['implementer', 'implementer briefing']]) {
      const output = vi.fn<(text: string) => void>();
      await assertBudget(scenario, () => runCli(['briefing', '--config', file.path, '--role', role, '--format', 'json'], output));
      expect(output).toHaveBeenCalledOnce();
    }
  } finally { file.remove(); }
});

it('binds a real board candidate to bulk GraphQL and the field-only REST attempt evidence', () => {
  boardState.issues = [issue(1, owned(1, 1))]; boardState.pulls = [pull(1)];
  vi.mocked(boardCi.boardCi).mockRestore();
  const native = nativeCiEvidence();
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ total_count: native.jobs.length, jobs: native.jobs }) } as ReturnType<typeof child.spawnSync>);
  const real = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((...args) => {
    const response = graphqlResult.parse(JSON.parse(String(real(...args))));
    if (response.data.repository?.[`head${candidateSha}`]) response.data.repository[`head${candidateSha}`] = graphqlHead();
    return JSON.stringify(response);
  });
  expect(assertBudget('board one CI candidate', () => projectBoard(boardState.config, 'example')).tasks).toHaveLength(1);
});

it('binds the board sensor to its existing read-only observation budget', async () => {
  const file = fixtureConfigFile();
  try {
    const output = vi.fn<(text: string) => void>();
    await assertBudget('sense board summary', () => runCli(['sense', '--config', file.path, '--sensor', 'board', '--format', 'json'], output));
    const { snapshot, ...summary } = sensorResult.parse(JSON.parse(output.mock.calls[0][0])).sensors[0].data;
    expect(summary).toEqual({ tasks: 0, actionable: 0, openPrs: 0, stages: { implementation: 0, ci: 0, review: 0, delivery: 0 }, ready: 0, waiting: 0, backlog: 0 });
    expect(snapshot).toMatchObject({ project: 'example', tasks: [] });
  } finally { file.remove(); }
});
