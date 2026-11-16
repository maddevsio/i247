import { expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as task from '../../src/task/task-status.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { writeFileSync } from 'node:fs';

import { runPreflight } from '../../src/preflight/cli.js';
import * as briefing from '../../src/cli/cli-read.js';
import { join } from 'node:path';
import { scopedConfigFile } from '../fixtures/scoped-config.js';
import { runCli } from '../../src/cli/cli.js';
const fixture = scopedConfigFile();
const args = ['preflight', '--config', fixture.path, '--project', 'example', '--role', 'implementer'];

it('renders the exact briefing, fixed instruction, stage help and optional live task', async () => {
  const brief = vi.spyOn(briefing, 'showBriefing').mockImplementation(context => { context.write('{"exact":"briefing"}'); });
  const status = vi.spyOn(task, 'projectTaskStatus').mockReturnValue({ stage: 'build', next: 'assigned owner' } as unknown as ReturnType<typeof task.projectTaskStatus>);
  try {
    for (const selectors of [[], ['--issue', '8']]) {
      let result = '';
      await runPreflight(cliInput([...args, ...selectors], text => { result += text; }, true));
      expect(result).toContain('Do not act. Reply only with a checklist:');
      expect(result).toContain('{"exact":"briefing"}');
      expect(result).toContain('Stage help');
      expect(result).toContain(selectors.length ? 'assigned owner' : 'null');
    }
    let json = '';
    await runPreflight(cliInput([...args, '--format', 'json'], text => { json = text; }, true));
    expect(JSON.parse(json).briefing).toEqual({ exact: 'briefing' });
  } finally { brief.mockRestore(); status.mockRestore(); }
});

it('checks raw Markdown through the CLI without interpreting it as a request', async () => {
  const temp = temporaryDirectory('preflight-');
  try {
    const input = join(temp.path, 'checklist.md');
    writeFileSync(input, '# Intent\nRead README.md; i247 briefing; i247 task-status; never ask the user.');
    let result = '';
    await runCli([...args, 'check', '--input', input], text => { result += text; });
    expect(result).toContain('preflight:');
    result = '';
    await runCli([...args, 'check', '--input', input, '--format', 'json'], text => { result += text; });
    expect(JSON.parse(result)).toHaveProperty('wrongContact', []);
  } finally { temp.remove(); }
});

it('refuses missing selectors, missing checklist and unsupported subcommands', async () => {
  await expect(runPreflight(cliInput(['preflight'], () => {}))).rejects.toThrow('requires config');
  await expect(runPreflight(cliInput([...args, 'check', '--input-file', '/missing/checklist'], () => {}, true))).rejects.toThrow('readable checklist');
  await expect(runPreflight(cliInput([...args, 'check'], () => {}, true))).rejects.toThrow('requires --input');
  await expect(runPreflight(cliInput([...args, 'other'], () => {}))).rejects.toThrow('Use preflight');
  await expect(runPreflight(cliInput([...args, '--input-file', '/extra'], () => {}, true))).rejects.toThrow('Use preflight');
});

it('preserves the full startup briefing through the actual CLI', async () => {
  let briefingJson = '';
  let promptJson = '';
  await runCli(['briefing', ...args.slice(1), '--format', 'json'], text => { briefingJson = text; });
  await runCli([...args, '--format', 'json'], text => { promptJson = text; });
  expect(JSON.parse(promptJson).briefing).toEqual(JSON.parse(briefingJson));
});
