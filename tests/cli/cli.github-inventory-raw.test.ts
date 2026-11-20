import { assign, base, decision, updateState } from '../fixtures/github-update-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as inputFiles from 'node:fs';
import { it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import * as configFile from '../../src/config/config-file.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('binds raw update/decision and generic tool publishers through their CLI entry points', async () => {
  const temp = temporaryDirectory('inventory-raw-');
  vi.spyOn(configFile, 'loadConfig').mockImplementation(() => updateState.f.config);
  const args = ['--config', 'fixture.yaml', '--session', 'builder', '--role', 'implementer', '--input-file', temp.path + '/input.json'];
  try {
    const state = updateState.f.state();
    const checkpoint = () => ({ ...base('checkpoint-' + updateState.f.state().version, 'checkpoint'), assignmentId: state.assignment!.id, workCycle: 1, progress: null,
      facts: { input: 'Requirements', output: 'Result', resources: ['schema'], checkpointDue: null, wait: null, next: 'Implement' } });
    inputFiles.writeFileSync(temp.path + '/input.json', JSON.stringify(checkpoint()));
    await assertBudget('raw task checkpoint', () => runCli(['github-call', 'github.update', ...args], () => {}));
    inputFiles.writeFileSync(temp.path + '/input.json', JSON.stringify(checkpoint()));
    await assertBudget('generic task checkpoint', () => runCli(['github-call', 'github.update', ...args], () => {}));
    assign();
    inputFiles.writeFileSync(temp.path + '/input.json', JSON.stringify(decision()));
    await assertBudget('raw scoped decision', () => runCli(['github-call', 'github.decision', ...args.map(value => {
      if (value === 'builder') return 'acceptor';
      if (value === 'implementer') return 'acceptor';
      return value;
    })], () => {}));
  } finally { temp.remove(); }
});
