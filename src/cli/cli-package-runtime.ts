import { resolve } from 'node:path';
import { activateRuntime, updateRuntime } from '../runtime/harness-runtime.js';
import { updatePackage } from '../runtime/package-runtime.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireCliOptions, type CliContext } from './cli-input.js';

export function runCliPackageRuntime(context: CliContext): void {
  const update = context.command === 'update';
  const source = update && context.values.ref !== undefined;
  const base = ['runtime', 'config', 'format'];
  const pins = ['artifact', 'sha', 'digest', 'package-version'];
  const required = update ? ['runtime', 'config', 'artifact', 'sha', 'digest'] as const : ['runtime'] as const;
  const selection = source
    ? requireCliOptions(context, ['runtime', 'config', 'ref'], [...base, 'ref'], 'Source update requires --runtime, --config and --ref without artifact options')
    : null;
  if (selection && !/^[a-f0-9]{40}$/.test(selection.ref)) throw new VerbRefusal('Source update requires --ref with a full source SHA in lowercase hex');
  const values = selection ?? requireCliOptions(context, [...required], update ? [...base, ...pins] : base, 'Select an installation with --runtime; update also requires --config and the artifact pins');
  const root = resolve(values.runtime);
  const json = values.format === 'json';
  const log = (line: string) => { (json ? process.stderr : process.stdout).write(`${line}\n`); };
  try {
    let restartRequired: boolean;
    if (selection) {
      restartRequired = updateRuntime('harness-update', root, selection.config, selection.ref, undefined, log);
    } else if (update) {
      restartRequired = updatePackage(root, values.config!, {
        artifact: values.artifact!, sha: values.sha!, digest: values.digest!, version: values['package-version'],
      }, log);
    } else {
      restartRequired = activateRuntime(root, null, log);
    }
    if (restartRequired) log('Restart any already-running i247 processes to use this release.');
    if (json) context.write(`${JSON.stringify({ command: context.command, runtime: root, status: 'verified', restartRequired })}\n`);
  } catch (error) { throw new VerbRefusal(String(error)); }
}
