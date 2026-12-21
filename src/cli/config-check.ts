import type { CliContext } from './input.js';
import { ConfigValidationError } from '../config/diagnostics.js';
import { readTrackedConfig } from '../config/tracked-config.js';

export function readConfigForCheck(path: string, output: CliContext['output']) {
  try { return readTrackedConfig(path); }
  catch (error) {
    if (!(error instanceof ConfigValidationError)) throw error;
    output({ valid: false, problems: error.problems }, () => `${error.message}\n`);
    process.exitCode = 2;
    return;
  }
}

export function checkLocalConfig(path: string, output: CliContext['output']) {
  const config = readConfigForCheck(path, output);
  if (!config) return;
  const { commitAuthorName, commitAuthorEmail } = config.delivery.queue;
  const result = { valid: true, problems: [] };
  if (commitAuthorName === 'Example factory' && commitAuthorEmail === 'factory@example.invalid') {
    const warning = 'delivery.queue: placeholder value; set the merge commit author for this installation';
    output({ ...result, warnings: [warning] }, () => `Config valid: ${path}\nWarning: ${warning}\n`);
    return;
  }
  output(result, () => `Config valid: ${path}\n`);
}
