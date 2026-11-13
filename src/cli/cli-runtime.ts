import { runtimeRoot, updateRuntime } from '../runtime/harness-runtime.js';
import { requireCliOptions, type CliContext } from './cli-input.js';
import { VerbRefusal } from './verb-refusal.js';

export function runCliRuntime(context: CliContext): void {
  const values = requireCliOptions(context, ['config'], ['config', 'runtime', 'ref', 'format'], 'Runtime commands require --config and accept only --runtime, --ref, --format');
  try { updateRuntime(context.command, values.runtime ?? runtimeRoot(), values.config, values.ref ?? 'origin/main'); }
  catch (error) { throw new VerbRefusal(String(error)); }
}
