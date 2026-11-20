import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import * as briefingCli from '../../src/cli/cli.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as task from '../../src/task/task-status.js';
import { writeFileSync } from 'node:fs';
import * as adr from '../../src/adr/adr-project.js';
import { join } from 'node:path';
import { scopedConfigFile } from '../fixtures/scoped-config.js';

const promptSchema = z.object({ briefing: z.unknown(), task: z.unknown(), instruction: z.string() });
const fixture = scopedConfigFile();
const args = ['briefing', '--config', fixture.path, '--role', 'implementer'];

it('preserves the exact full briefing in the dry-run prompt and adds the fixed instruction', async () => {
  let briefingJson = '';
  let promptJson = '';
  await briefingCli.runCli([...args, '--format', 'json'], text => { briefingJson = text; });
  await briefingCli.runCli([...args, '--dry-run', '--format', 'json'], text => { promptJson = text; });
  const prompt = promptSchema.parse(JSON.parse(promptJson));
  expect(prompt.briefing).toEqual(JSON.parse(briefingJson));
  expect(prompt.task).toBeNull();
  expect(prompt.instruction).toContain('Do not act. Reply only with a checklist:');
  let text = '';
  await briefingCli.runCli([...args, '--dry-run'], value => { text = value; });
  expect(text).toContain('Stage help and expected steps');
  expect(text.startsWith(prompt.instruction)).toBe(true);
  let section = '';
  await briefingCli.runCli([...args, '--section', 'roleContext'], value => { section = value; });
  expect(JSON.parse(section)).toEqual([]);
});

it('includes live task stage and prerequisites using the existing briefing observation', async () => {
  const status = vi.spyOn(task, 'projectTaskStatus').mockReturnValue({ stage: 'build', next: 'assigned owner', assignment: null, decisionAssignments: [], labels: [] } as unknown as ReturnType<typeof task.projectTaskStatus>);
  const matched = vi.spyOn(adr, 'matchedAdrs').mockReturnValue([]);
  try {
    let result = '';
    await briefingCli.runCli([...args, '--dry-run', '--issue', '8', '--format', 'json'], text => { result = text; });
    expect(JSON.parse(result)).toMatchObject({ task: { stage: 'build', next: 'assigned owner' } });
    expect(status).toHaveBeenCalledOnce();
  } finally { status.mockRestore(); matched.mockRestore(); }
});

it('checks a raw Markdown plan through the briefing CLI', async () => {
  const temp = temporaryDirectory('briefing-plan-');
  try {
    const input = join(temp.path, 'checklist.md');
    writeFileSync(input, '# Intent\nRead README.md, docs/architecture.md, docs/interfaces.md. i247 briefing; i247 task-status; never ask the user.');
    let result = '';
    await briefingCli.runCli([...args, '--check-plan', input], text => { result = text; });
    expect(result).toContain('plan: PASS');
    await briefingCli.runCli([...args, '--check-plan', input, '--format', 'json'], text => { result = text; });
    expect(JSON.parse(result)).toMatchObject({ pass: true, wrongContact: [] });
  } finally { temp.remove(); }
});

it('refuses unreadable plans and incompatible briefing modes', () => {
  expect(() => briefingCli.runCli([...args, '--check-plan', '/missing/checklist'], () => {})).toThrow('readable checklist');
  expect(() => briefingCli.runCli([...args, '--dry-run', '--check-plan', '/plan'], () => {})).toThrow('mutually exclusive');
  for (const mode of [['--dry-run'], ['--check-plan', '/plan']]) {
    expect(() => briefingCli.runCli([...args, ...mode, '--section', 'roleContext'], () => {})).toThrow('omit --section');
  }
});

it.each([
  ['implementer', 'Create a feature branch before task-start; pass --checkout <absolute-worker-worktree>.'],
  ['reviewer', 'Before the decision: git switch --detach <sha> in your worker worktree.'],
])('includes the normal text briefing role rules for %s in both dry-run formats', async (role, required) => {
  const selected = [...args.slice(0, -1), role];
  let normal = '';
  let dryRun = '';
  let json = '';
  await briefingCli.runCli(selected, text => { normal = text; });
  await briefingCli.runCli([...selected, '--dry-run'], text => { dryRun = text; });
  await briefingCli.runCli([...selected, '--dry-run', '--format', 'json'], text => { json = text; });
  const normalRules = normal.match(/^rule: .+$/gm);
  expect(normalRules).toContain(`rule: ${required}`);
  expect(dryRun.match(/^rule: .+$/gm)).toEqual(normalRules);
  expect(JSON.parse(json) as unknown).toHaveProperty('rules', normalRules!.map(rule => rule.slice('rule: '.length)));
});
