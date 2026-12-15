import { observeUpdateSchedules } from '../schedules/schedule-update-observation.js';
import { renderUpdateFindings, scheduleUpdateFindings } from '../schedules/schedule-update-findings.js';
import { resolve } from 'node:path';
import { checkRelease } from '../runtime/release-check.js';
import { activateRuntime, runtimeRoot } from '../runtime/verified-runtime.js';
import { updatePackage, updatePackageFromSource } from '../runtime/package-runtime.js';
import { updatePublishedPackage } from '../runtime/published-package.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireCliOptions, type CliContext } from './input.js';

const commonOptions = ['runtime', 'config', 'format'];
const localPins = ['artifact', 'sha', 'digest'] as const;
const updateUsage = 'Select an installation with --runtime; update also requires --config and either --ref [--repo], --release <version-or-sha> or --artifact --sha --digest';

type ReleaseMetadata = { sha?: string; version?: string; releaseNotes?: string };

function updateClient(context: CliContext, root: string, identity: ReleaseMetadata, log: (line: string) => void) {
  if (context.values.ref) {
    const values = requireCliOptions(context, ['config', 'ref'], [...commonOptions, 'ref', 'repo'], updateUsage);
    identity.sha = values.ref;
    return updatePackageFromSource(root, values.config, values.ref, values.repo, log);
  }
  if (context.values.release) {
    const values = requireCliOptions(context, ['config', 'release'], [...commonOptions, 'release'], updateUsage);
    return updatePublishedPackage(root, values.config, values.release, identity, log);
  }
  const values = requireCliOptions(context, ['config', ...localPins], [...commonOptions, ...localPins, 'package-version'], updateUsage);
  Object.assign(identity, { sha: values.sha, version: values['package-version'] });
  return updatePackage(root, values.config, { artifact: values.artifact, sha: values.sha, digest: values.digest, version: values['package-version'] }, log);
}

function reportReleaseCheck(context: CliContext) {
  const root = context.values.runtime ? resolve(context.values.runtime) : runtimeRoot();
  const values = { ...context.values };
  if (!context.explicitConfig) delete values.config;
  requireCliOptions({ ...context, values }, ['check'], ['check', 'runtime', 'format'], '--check accepts only --runtime and --format');
  const result = checkRelease(root);
  const { active, latest } = result;
  context.output({ command: 'update', runtime: root, ...result }, () => [
    result.status, `Active: ${active ? `i247 ${active.version} (${active.sha})` : 'unknown'}`,
    ...(latest ? [`Latest: i247 ${latest.version} (${latest.sha})`, latest.releaseNotes] : []),
    ...('reason' in result ? [result.reason] : []), '',
  ].join('\n'));
}

function updateWithScheduleFindings(context: CliContext, root: string, identity: ReleaseMetadata, log: (line: string) => void) {
  const before = observeUpdateSchedules(context.values.config);
  const result = updateClient(context, root, identity, log);
  const after = observeUpdateSchedules(context.values.config);
  return { ...result, schedules: scheduleUpdateFindings(before, after, root, result.sha) };
}

export function runCliPackageRuntime(context: CliContext): void {
  const update = context.command === 'update';
  if (update && context.values.check) return reportReleaseCheck(context);
  const { runtime, format } = requireCliOptions(context, ['runtime'], update ? [...commonOptions, ...localPins, 'package-version', 'ref', 'repo', 'release'] : commonOptions, updateUsage);
  const root = resolve(runtime);
  const json = format === 'json';
  const identity: ReleaseMetadata = {};
  const log = (line: string) => { (json ? process.stderr : process.stdout).write(`${line}\n`); };
  const output = (result: object) => context.write(`${JSON.stringify({ command: context.command, runtime: root, ...identity, ...result })}\n`);
  try {
    const result = update ? updateWithScheduleFindings(context, root, identity, log)
      : { restartRequired: activateRuntime(root, null, log) };
    if (result.restartRequired) log('Restart any already-running i247 processes to use this release.');
    if (json) output({ status: 'verified', ...result });
    if ('schedules' in result) for (const line of renderUpdateFindings(result.schedules)) log(line);
  } catch (error) {
    if (json && update) output({ status: 'refused', reason: (error as Error).message });
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal(String(error));
  }
}
