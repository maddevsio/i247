import { resolve } from 'node:path';
import { activateRuntime } from '../runtime/harness-runtime.js';
import { updatePackage, updatePackageFromSource } from '../runtime/package-runtime.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireCliOptions, type CliContext } from './cli-input.js';

const commonOptions = ['runtime', 'config', 'format'];
const updateUsage = 'Select an installation with --runtime; update also requires --config and either --ref [--repo] or --artifact --sha --digest';

function updateClient(context: CliContext, root: string, log: (line: string) => void) {
  if (context.values.ref) {
    const values = requireCliOptions(context, ['config', 'ref'], [...commonOptions, 'ref', 'repo'], updateUsage);
    return updatePackageFromSource(root, values.config, values.ref, values.repo, log);
  }
  const pins = ['artifact', 'sha', 'digest'] as const;
  const values = requireCliOptions(context, ['config', ...pins], [...commonOptions, ...pins, 'package-version'], updateUsage);
  return updatePackage(root, values.config, { artifact: values.artifact, sha: values.sha, digest: values.digest, version: values['package-version'] }, log);
}

export function runCliPackageRuntime(context: CliContext): void {
  const update = context.command === 'update';
  const { runtime, format } = requireCliOptions(context, ['runtime'], update ? [...commonOptions, 'artifact', 'sha', 'digest', 'package-version', 'ref', 'repo'] : commonOptions, updateUsage);
  const root = resolve(runtime);
  const json = format === 'json';
  const log = (line: string) => { (json ? process.stderr : process.stdout).write(`${line}\n`); };
  try {
    const restartRequired = update ? updateClient(context, root, log) : activateRuntime(root, null, log);
    if (restartRequired) log('Restart any already-running i247 processes to use this release.');
    if (json) context.write(`${JSON.stringify({ command: context.command, runtime: root, status: 'verified', restartRequired })}\n`);
  } catch (error) {
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal(String(error));
  }
}
