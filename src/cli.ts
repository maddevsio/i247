import { ciNext, ciSnapshot } from './ci.js';
import { parseArgs } from 'node:util';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadConfig } from './config-file.js';
import { capacitySnapshot } from './capacity.js';
import { authorize, Factory } from './domain/engine.js';
import { runDemo } from './demo.js';
import { startMcp } from './stdio.js';
import { Store } from './storage.js';
import { callTool, createTools, createGithubTools } from './tools.js';
import { startupContext } from './bootstrap.js';
import { runGithubCommand } from './github-cli.js';

/** CLI and MCP use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    'prose-file': { type: 'string' }, 'expected-body-hash': { type: 'string' }, contract: { type: 'string' }, 'input-file': { type: 'string' }, format: { type: 'string' }, issue: { type: 'string' },
    sha: { type: 'string' }, run: { type: 'string' }, ref: { type: 'string' }, mode: { type: 'string' }, pr: { type: 'string' },
    config: { type: 'string' }, db: { type: 'string' }, role: { type: 'string' }, session: { type: 'string' }, project: { type: 'string' },
    task: { type: 'string' }, revision: { type: 'string' }, check: { type: 'string' }, checkout: { type: 'string' },
  } });
  const [command, name, input] = positionals;
  if (command !== 'verify' && [values.task, values.revision, values.check, values.checkout].some(value => value !== undefined)) throw new Error('Verification selectors require verify');
  if (command === 'github-call' || command === 'github-serve') {
    if (!values.config || !values.role || !values.session || values.db !== undefined) throw new Error('GitHub process requires configured immutable startup role/session; no database');
    const tools = createGithubTools(loadConfig(values.config), { role: values.role, sessionId: values.session });
    if (command === 'github-serve') {
      if (positionals.length !== 1 || values['input-file'] !== undefined) throw new Error('github-serve accepts no tool input');
      startMcp(tools, () => undefined);
    } else {
      if (positionals.length !== 2 || !values['input-file']) throw new Error('github-call requires tool and input-file');
      const source = fs.readFileSync(values['input-file'], 'utf8');
      if (Buffer.byteLength(source) > 65536) throw new Error('GitHub tool input exceeds 65536 bytes');
      const result = callTool(tools, name!, JSON.parse(source));
      write(`${JSON.stringify(result, null, 2)}\n`);
      if (result && typeof result === 'object' && 'ready' in result && result.ready === false) throw new Error('Result recorded/published; delivery remains blocked');
    }
    return;
  }
  if (['pr-status', 'pr-status-update', 'task-status', 'pr-check', 'task-deliver'].includes(command)) {
    runGithubCommand(command, values, positionals, write);
    return;
  }
  if (command === 'ci-status') {
    if (!values.config || values.db !== undefined || positionals.length !== 1) throw new Error('ci-status requires config; no database or extra arguments');
    const snapshot = ciSnapshot(loadConfig(values.config), { sha: values.sha, run: values.run, mode: values.mode, pr: values.pr });
    write(`${JSON.stringify({ ...snapshot, ...(values.ref === undefined ? {} : { next: ciNext(snapshot, values.ref) }) }, null, 2)}\n`);
    return;
  }
  if (command === 'capacity') {
    if (!values.config || !values.role || !values.session || values.db !== undefined || positionals.length !== 1) throw new Error('capacity requires config, role and session; no database or extra arguments');
    const config = loadConfig(values.config);
    authorize(config, { role: values.role, sessionId: values.session }, 'capacity.snapshot');
    write(`${JSON.stringify(capacitySnapshot(config), null, 2)}\n`);
    return;
  }
  if (command === 'context-get') {
    if (!values.config || !values.role || !values.project) throw new Error('context-get requires --config PATH --role ROLE --project PROJECT');
    if (positionals.length !== 1 || values.db !== undefined || values.session !== undefined) throw new Error('context-get accepts only --config, --role and --project; task context is optional separate input');
    write(startupContext(loadConfig(values.config), values.role, values.project));
    return;
  }
  if (command === 'demo') {
    if (!values.config) throw new Error('demo requires --config PATH');
    write(`${JSON.stringify(runDemo(loadConfig(values.config)), null, 2)}\n`);
    return;
  }
  if (!values.config || !values.db || !values.role || !values.session) throw new Error('Required: --config PATH --db PATH --role ROLE --session SESSION');
  if (command !== 'serve' && command !== 'call' && command !== 'tools' && command !== 'verify') throw new Error('Expected serve, tools, verify, or call TOOL JSON');
  if (command === 'call' && (name === undefined || input === undefined)) throw new Error('call requires a tool name and JSON arguments');
  const config = loadConfig(values.config);
  fs.mkdirSync(path.dirname(values.db), { recursive: true });
  const store = new Store(values.db);
  let serving = false;
  try {
    const tools = createTools(config, { role: values.role, sessionId: values.session }, new Factory(config, store));
    if (command === 'verify') {
      if (!values.task || !values.revision || !values.check || !values.checkout || positionals.length !== 1) throw new Error('verify requires task, revision, check and checkout');
      const result = callTool(tools, 'check.run', { taskId: values.task, revision: values.revision, check: values.check, checkout: values.checkout }) as { result: { passed: boolean } };
      write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.result.passed) throw new Error('Verification failed; attempt and bounded result recorded');
    } else if (command === 'serve') {
      startMcp(tools, () => store.close());
      serving = true;
    } else {
      const result = command === 'tools' ? tools.map(({ name: toolName, description }) => ({ name: toolName, description })) : callTool(tools, name!, JSON.parse(input!));
      write(`${JSON.stringify(result, null, 2)}\n`);
    }
  } finally {
    if (!serving) store.close();
  }
}
