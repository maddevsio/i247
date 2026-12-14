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
  if (readConfigForCheck(path, output)) output({ valid: true, problems: [] }, () => `Config valid: ${path}\n`);
}
