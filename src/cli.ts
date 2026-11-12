import { dispatchCi } from './queue-ci.js';
import { runFinding } from './finding.js';
import { checkoutCommands } from './task-checkout.js';
import * as makeInput from './make-input.js';
import { projectBoard } from './board.js';
import { requireReleasedWriter } from './writer-release.js';
import { VerbRefusal } from './verb-refusal.js';
import { deliverQueue, renderDeliveryQueue } from './deliver-queue.js';
import { handover, renderHandover } from './handover.js';
import { verbCommands, runVerbCommand } from './verb-cli.js';
import { renderBoard } from './output/board.js';
import { renderCapacity, renderCi, renderBriefing, renderHelp, renderVerification, renderUpdate, renderDecision } from './output/cli.js';
import { waitForCi } from './ci-wait.js';
import { ciActionableBrief } from './ci-brief.js';
import { ciNext, ciSnapshot } from './ci.js';
import { parseArgs } from 'node:util';
import * as fs from 'node:fs';
import { loadConfig } from './config-file.js';
import { capacitySnapshot } from './capacity.js';
import { authorize } from './authorization.js';
import { runVerification } from './verification.js';
import { commandHelp, commandCatalog } from './command-catalog.js';
import { callTool, createGithubTools } from './tools.js';
import { startupContext } from './bootstrap.js';
import { runTaskEdit } from './task-edit.js';
import { runTaskNew } from './task-new.js';
import { runGithubCommand } from './github-cli.js';

/** CLI commands use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void | Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    'make-env': { type: 'boolean' }, 'target-role': { type: 'string' }, 'target-session': { type: 'string' }, summary: { type: 'string' }, verdict: { type: 'string' }, notes: { type: 'string' },

    row: { type: 'string' }, status: { type: 'string' }, problem: { type: 'string' },
    class: { type: 'string' }, 'fixed-by': { type: 'string' }, 'found-in': { type: 'string' },
    priority: { type: 'string' }, state: { type: 'string' }, max: { type: 'string' }, title: { type: 'string' }, parent: { type: 'string' }, depends: { type: 'string' }, blocks: { type: 'string' }, 'dry-run': { type: 'boolean' },
    'prose-file': { type: 'string' }, 'expected-body-hash': { type: 'string' }, 'input-file': { type: 'string' }, format: { type: 'string' }, issue: { type: 'string' },
    wait: { type: 'boolean' }, sha: { type: 'string' }, run: { type: 'string' }, ref: { type: 'string' }, mode: { type: 'string' }, pr: { type: 'string' },
    config: { type: 'string' }, db: { type: 'string' }, role: { type: 'string' }, session: { type: 'string' }, project: { type: 'string' },
    task: { type: 'string' }, revision: { type: 'string' }, check: { type: 'string' }, checkout: { type: 'string' },
  } });
  const [command, name] = positionals;
  if (values['make-env']) {
    Object.assign(values, makeInput.makeTextValues(command, process.env));
    delete values['make-env'];
  }
  if (values.format !== undefined && !['text', 'json', 'brief', 'markdown'].includes(values.format)) throw new VerbRefusal('Output format must be text or json (brief/markdown alias text)');
  const output = (result: unknown, render: () => string, spaces: number | undefined = 2) => write(values.format === 'json' ? `${JSON.stringify(result, null, spaces)}\n` : render());
  if (values.wait && command !== 'ci-status') throw new VerbRefusal('--wait requires ci-status');
  if (command === 'help') {
    write(['project-24-7 commands', ...commandCatalog.map(entry => `  make ${entry.name} ${entry.inputs}  ${entry.description}`), '  make setup | check | test | duplicates | deadcode | build'].join('\n') + '\n');
    return;
  }
  if ([...verbCommands, 'finding', 'ci-dispatch', 'deliver-queue', 'task-edit', 'task-new', 'github-call', 'pr-status-update', 'pr-check', 'task-deliver'].includes(command) && values.config && values.project) {
    const config = loadConfig(values.config);
    const settings = config.projects[values.project]?.githubReadiness;
    if (settings) requireReleasedWriter(settings.testFixture, values.config, values.project);
  }
  if (command === 'finding') {
    runFinding(values, positionals, write);
    return;
  }
  if (command === 'task-edit') {
    runTaskEdit(values, positionals, write);
    return;
  }
  if (command === 'task-new') {
    runTaskNew(values, positionals, write);
    return;
  }
  if (command !== 'verify' && [values.task, values.revision, values.check, ...(checkoutCommands.includes(command) ? [] : [values.checkout])].some(value => value !== undefined)) throw new VerbRefusal('Verification selectors require verify');
  if (verbCommands.includes(command)) {
    runVerbCommand(command, values as Record<string, string | undefined>, positionals, write);
    return;
  }
  if (command === 'command-help') {
    if (!values.config || !values.role || !values.project || positionals.length !== 2) throw new VerbRefusal('command-help requires config, role, project and command');
    const config = loadConfig(values.config);
    if (!Object.hasOwn(config.projects, values.project)) throw new VerbRefusal('Unknown project');
    const result = commandHelp(config, values.role, name!, values.project, values.config);
    output(result, () => renderHelp(result));
    return;
  }
  if (command === 'github-call') {
    if (!values.config || !values.role || !values.session || !values.project || values.db !== undefined) throw new VerbRefusal('GitHub process requires configured immutable startup role/session and project; no database');
    const config = loadConfig(values.config);
    if (!Object.hasOwn(config.projects, values.project)) throw new VerbRefusal('Unknown project');
    if (positionals.length !== 2 || !values['input-file']) throw new VerbRefusal('github-call requires tool and input-file');
    const source = fs.readFileSync(values['input-file'], 'utf8');
    if (Buffer.byteLength(source) > 65536) throw new VerbRefusal('GitHub tool input exceeds 65536 bytes');
    let input: unknown;
    try { input = JSON.parse(source); }
    catch (error) {
      if (error instanceof SyntaxError) throw new VerbRefusal(`Invalid JSON input in ${values['input-file']}; correct the file to contain valid JSON`);
      throw error;
    }
    if (!input || typeof input !== 'object' || !('projectId' in input) || input.projectId !== values.project) throw new VerbRefusal('Input projectId must match selected project');
    const tools = createGithubTools(config, { role: values.role, sessionId: values.session });
    const result = callTool(tools, name!, input);
    output(result, () => name === 'github.decision' ? renderDecision(result) : renderUpdate(result), 0);
    return;
  }
  if (['pr-status', 'pr-status-update', 'task-status', 'pr-check', 'task-deliver'].includes(command)) {
    runGithubCommand(command, values as Record<string, string | undefined>, positionals, write);
    return;
  }
  if (command === 'board') {
    if (!values.config || !values.project || positionals.length !== 1 || Object.keys(values).some(key => !['config', 'project', 'format'].includes(key))) throw new VerbRefusal('board requires config and project; no extra arguments');
    const board = projectBoard(loadConfig(values.config), values.project);
    output(board, () => renderBoard(board));
    return;
  }
  if (command === 'ci-dispatch') {
    if (!values.config || !values.project || !values.pr || !values.sha || !values.ref || positionals.length !== 1 || Object.keys(values).some(key => !['config', 'project', 'pr', 'sha', 'ref', 'format'].includes(key))) throw new VerbRefusal('ci-dispatch requires config, project, PR, SHA and REF only');
    const config = loadConfig(values.config);
    if (!Object.hasOwn(config.projects, values.project)) throw new VerbRefusal('Unknown project');
    const result = dispatchCi(config, values.project, Number(values.pr), values.sha, values.ref);
    output(result, () => `CI request observed: ${result.status}; next: make ci-status PROJECT=${values.project} PR=${values.pr} SHA=${values.sha} REF=${values.ref} WAIT=1\n`);
    return;
  }
  if (command === 'ci-status') {
    if (!values.config || !values.project || values.db !== undefined || positionals.length !== 1) throw new VerbRefusal('ci-status requires config and project; no database or extra arguments');
    const config = loadConfig(values.config);
    const request = { sha: values.sha, run: values.run, mode: values.mode, pr: values.pr, project: values.project };
    const finish = (snapshot: ReturnType<typeof ciSnapshot>) => {
      const next = ciNext(snapshot, values.ref ?? '', snapshot.pr);
      const result = { brief: ciActionableBrief(snapshot, next), ...snapshot, next };
      output(result, () => renderCi(result));
    };
    let progress = '';
    if (values.wait) return waitForCi(config, request, message => { progress += message; }).then(snapshot => {
      if (progress) process.stderr.write(progress);
      finish(snapshot);
      if (snapshot.status !== 'success') process.exitCode = 2;
    });
    finish(ciSnapshot(config, request));
    return;
  }
  if (command === 'capacity') {
    if (!values.config || !values.role || !values.session || values.db !== undefined || positionals.length !== 1) throw new VerbRefusal('capacity requires config, role and session; no database or extra arguments');
    if (values.project !== undefined) throw new VerbRefusal('capacity is factory-wide and does not accept project');
    const config = loadConfig(values.config);
    authorize(config, { role: values.role, sessionId: values.session }, 'capacity.snapshot');
    return capacitySnapshot(config).then(snapshot => { output(snapshot, () => renderCapacity(snapshot)); });
  }
  if (command === 'deliver-queue') {
    if (!values.config || !values.project || !values.role || !values.session || positionals.length !== 1 || Object.keys(values).some(key => !['config', 'project', 'role', 'session', 'format', 'max'].includes(key))) throw new VerbRefusal('deliver-queue requires config, project, coordinator role, session and optional max only');
    if (values.max !== undefined && !/^[1-9][0-9]*$/.test(values.max)) throw new VerbRefusal('MAX must be a positive integer');
    const result = deliverQueue(loadConfig(values.config), values.project, { role: values.role, sessionId: values.session }, values.max === undefined ? undefined : Number(values.max));
    return result.then(snapshot => {
      output(snapshot, () => renderDeliveryQueue(snapshot));
      if (snapshot.entries.some(entry => entry.next.startsWith('Delivery blocked by priority:'))) process.exitCode = 2;
    });
  }
  if (command === 'handover') {
    if (!values.config || !values.project || !values.role || !values.session || positionals.length !== 1 || Object.keys(values).some(key => !['config', 'project', 'role', 'session', 'format'].includes(key))) throw new VerbRefusal('handover requires config, project, coordinator role and session only');
    const result = handover(loadConfig(values.config), values.project, values.role, values.session);
    output(result, () => renderHandover(result));
    return;
  }
  if (command === 'briefing') {
    if (!values.config || !values.role || !values.project) throw new VerbRefusal('briefing requires --config PATH --role ROLE --project PROJECT');
    if (positionals.length !== 1 || values.db !== undefined || values.session !== undefined) throw new VerbRefusal('briefing accepts only --config, --role and --project; task context is optional separate input');
    const config = loadConfig(values.config);
    const context = JSON.parse(startupContext(config, values.role, values.project, values.config));
    if (values.role === config.topology.coordinator && config.projects[values.project].githubReadiness) context.board = projectBoard(config, values.project);
    const source = JSON.stringify(context, null, 2) + '\n';
    write(values.format === 'json' ? source : renderBriefing(source));
    return;
  }
  if (command === 'verify') {
    if (!values.config || !values.role || !values.session || !values.project || !values.revision || !values.check || !values.checkout || values.db !== undefined || positionals.length !== 1) throw new VerbRefusal('verify requires config, role, session, project, revision, check and checkout; no database');
    const result = runVerification(loadConfig(values.config), { role: values.role, sessionId: values.session }, { projectId: values.project, revision: values.revision, check: values.check, checkout: values.checkout });
    output(result, () => renderVerification(result));
    if (!result.passed) throw new Error('Verification failed');
    return;
  }
  throw new VerbRefusal('Unknown command; use make help');
}
