import { ciSnapshot } from './ci.js';
import { parseArgs } from 'node:util';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadConfig } from './config-file.js';
import { capacitySnapshot } from './capacity.js';
import { authorize, Factory } from './domain/engine.js';
import { runDemo } from './demo.js';
import { startMcp } from './stdio.js';
import { Store } from './storage.js';
import { callTool, createTools } from './tools.js';
import { startupContext } from './bootstrap.js';
import { observePr } from './pr-observation.js';
import { prStatus, readinessMarkdown, publishReadiness } from './pr-status.js';

/** CLI and MCP use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    format: { type: 'string' },
    sha: { type: 'string' }, run: { type: 'string' }, mode: { type: 'string' }, pr: { type: 'string' },
    config: { type: 'string' }, db: { type: 'string' }, role: { type: 'string' }, session: { type: 'string' }, project: { type: 'string' },
    task: { type: 'string' }, revision: { type: 'string' }, check: { type: 'string' }, checkout: { type: 'string' },
  } });
  const [command, name, input] = positionals;
  if (command !== 'verify' && [values.task, values.revision, values.check, values.checkout].some(value => value !== undefined)) throw new Error('Verification selectors require verify');
  if (command === 'pr-status' || command === 'pr-status-update') {
    if (!values.config || !values.project || !values.pr || !/^[1-9][0-9]*$/.test(values.pr) || !Number.isSafeInteger(Number(values.pr)) || positionals.length !== 1 || values.db !== undefined || values.role !== undefined || values.session !== undefined) throw new Error('PR status requires config, project and positive PR number; no database, role, session or extra arguments');
    if (values.format !== 'markdown' && values.format !== 'json') throw new Error('PR status format must be markdown or json');
    const config = loadConfig(values.config);
    const project = Object.hasOwn(config.projects, values.project) ? config.projects[values.project] : undefined;
    if (!project?.githubReadiness) throw new Error('Project has no configured GitHub readiness contract');
    const settings = project.githubReadiness;
    const result = command === 'pr-status-update' ? publishReadiness(settings, Number(values.pr)) : prStatus(settings, observePr(settings, Number(values.pr)));
    write(`${command === 'pr-status' && values.format === 'markdown' ? readinessMarkdown(result as ReturnType<typeof prStatus>) : JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === 'ci-status') {
    if (!values.config || values.db !== undefined || positionals.length !== 1) throw new Error('ci-status requires config; no database or extra arguments');
    write(`${JSON.stringify(ciSnapshot(loadConfig(values.config), { sha: values.sha, run: values.run, mode: values.mode, pr: values.pr }), null, 2)}\n`);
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
