import { workflowOperationInput } from './workflow-operation-input.js';
import { promisify } from 'node:util';
import { setTimeout } from 'node:timers/promises';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import type { CliContext } from '../cli/cli-input.js';
import { exactDecisionRevision } from '../config/state/workflow-migrations.js';
import { t3Environment } from '../config/t3-selectors.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireCurrentWorkflowWriter, requireVerifiedRelease } from '../task/writer-release.js';
import { cliCommand } from './cli-command.js';
import { runtimeRoot, withRecoveredWriter } from './harness-runtime.js';
import { assertManagementRunning, readWorkflowTaskState } from './management-state.js';
import { readT3Thread } from './t3-thread.js';
import { workflowDecisionPolicyMarker } from './prepare-runtime-state.js';
import { readDecisionRecovery, readRecoveredDecision } from './workflow-receipts.js';

const transcript = z.object({ messages: z.array(z.object({ role: z.string(), text: z.string() })) });
const briefing = /^Read AGENTS\.md and use Node\.js to run the i247 launcher at ("(?:[^"\\]|\\.)*") with arguments briefing --role \S+ --issue (\d+) --config ("(?:[^"\\]|\\.)*") --section all\./;
const decisionHead = z.object({ head: commitShaSchema });
const recoveryDeadlineMs = 60_000;
const checkpointRetryDelayMs = 500;

function recordedRelease(root: string, configPath: string, issue: number, thread: string) {
  const { messages } = transcript.parse(readT3Thread('t3', thread));
  const paths = new Set(messages.flatMap(message => {
    const match = message.role === 'system' && briefing.exec(message.text);
    return match && Number(match[2]) === issue && JSON.parse(match[3]) === configPath ? [String(JSON.parse(match[1]))] : [];
  }));
  const launcher = paths.values().next().value;
  if (paths.size !== 1 || !launcher) throw new VerbRefusal('T3 did not record a unique original release in the decision briefing.');
  const source = dirname(dirname(launcher));
  if (dirname(source) !== realpathSync(root) || !/^release-[a-z0-9]+$/i.test(basename(source))
    || launcher !== join(source, 'bin/i247.mjs') || realpathSync(source) !== source || realpathSync(launcher) !== launcher) {
    throw new VerbRefusal('The decision briefing does not point to a retained release in this runtime.');
  }
  if (!existsSync(join(source, workflowDecisionPolicyMarker))) {
    throw new VerbRefusal('The retained release predates exact-CI decision receipts.');
  }
  requireVerifiedRelease(source);
  return source;
}

async function resumeCheckpoint(parent: string, checkpoint: Awaited<ReturnType<typeof readDecisionRecovery>>, admit: () => void) {
  const [command, ...prefix] = cliCommand(['t3']);
  const { execFile } = await import('node:child_process');
  admit();
  await promisify(execFile)(command, [...prefix, 'workflow', 'resume', '--json', checkpoint.run], {
    encoding: 'utf8', timeout: 30_000, maxBuffer: 1048576,
  });
  const deadline = performance.now() + recoveryDeadlineMs;
  do {
    const result = await readRecoveredDecision(parent, checkpoint);
    if (result) return result;
    admit();
    await setTimeout(checkpointRetryDelayMs);
  } while (performance.now() < deadline);
  throw new VerbRefusal('Timed out waiting for the resumed decision checkpoint. Inspect its T3 receipt before retrying.');
}

export async function recoverDecision({ values, output }: CliContext) {
  const { path, config, contract, issue, candidate: { pr, head } } = workflowOperationInput(values, 'Decision recovery');
  const root = realpathSync(runtimeRoot());
  const receipt = await withRecoveredWriter(root, async () => {
    requireCurrentWorkflowWriter(contract.testFixture, root);
    const admit = () => assertManagementRunning(config, path, exactDecisionRevision);
    admit();
    const stored = readWorkflowTaskState(config, path, issue);
    if (!stored?.candidate || stored.candidate.pr !== pr || stored.candidate.head !== head) {
      throw new VerbRefusal('Decision recovery requires the recorded issue, PR and exact candidate head.');
    }
    const parent = stored.assignment.run;
    const checkpoint = await readDecisionRecovery(parent);
    if (decisionHead.parse(checkpoint.result).head !== head || checkpoint.thread.environment !== null && checkpoint.thread.environment !== t3Environment(config)) {
      throw new VerbRefusal('The paused decision does not match the recorded head or configured environment.');
    }
    const source = recordedRelease(root, path, issue, checkpoint.thread.threadId);
    return { source, resume: async () => ({ run: checkpoint.run, ...await resumeCheckpoint(parent, checkpoint, admit) }) };
  });
  output(receipt, () => `Recovered decision in ${receipt.run}: ${receipt.publication}\n`);
}
