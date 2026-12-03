import { asymmetric } from '../../fixtures/assertions/asymmetric.js';
import { verbState } from '../../fixtures/task-verb-fixture.js';
import { expect, it, vi } from 'vitest';
import * as cli from '../../../src/cli/cli.js';
import { cliInput } from '../../../src/cli/cli-input.js';
import * as schemas from '../../../src/cli/command-schema.js';
import * as configFile from '../../../src/config/config-file.js';

it('registers triage execution and keeps its action/reason flags scoped to that verb', async () => {
  vi.spyOn(configFile, 'loadConfig').mockImplementation(() => verbState.f.config);
  const selectors = ['--config', 'fixture', '--role', 'coordinator', '--session', 'director', '--issue', '8'];
  const output: string[] = [];
  await cli.runCli(['task-triage', ...selectors, '--action', 'keep', '--reason', 'Deliver bounded scope', '--format', 'json'], value => output.push(value));
  expect(JSON.parse(output.join(''))).toMatchObject({ command: 'task-triage', next: asymmetric.stringContaining('keep: Deliver bounded scope') });
  expect(verbState.f.state().triage).toMatchObject({ action: 'keep', reason: 'Deliver bounded scope' });
  expect(() => cliInput(['board', '--action', 'keep'], () => {})).toThrow('Unknown option');
  expect(() => cliInput(['board', '--reason', 'example'], () => {})).toThrow('Unknown option');
  expect(schemas.commandSchema('task-triage').safeParse({ project: 'example', role: 'coordinator', session: 'director', issue: '8', action: 'invented', reason: 'example' }).success).toBe(false);
});
