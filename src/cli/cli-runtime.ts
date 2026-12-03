import { runtimeRoot, updateRuntime } from '../runtime/harness-runtime.js';
import { requireCliOptions, type CliContext } from './cli-input.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function runCliRuntime(context: CliContext): void {
  const values = requireCliOptions(context, ['config'], ['config', 'runtime', 'ref', 'format'], 'Runtime commands require --config and accept only --runtime, --ref, --format');
  const root = values.runtime ?? runtimeRoot();
  const json = values.format === 'json';
  const log = (line: string) => { (json ? process.stderr : process.stdout).write(`${line}\n`); };
  try {
    updateRuntime(context.command, root, values.config, values.ref ?? 'origin/main', undefined, log);
    if (json) context.write(`${JSON.stringify({ command: context.command, runtime: root, status: 'verified' })}\n`);
  }
  catch (error) { throw new VerbRefusal(String(error)); }
}
