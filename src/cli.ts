import { parseArgs } from 'node:util';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadConfig } from './config-file.js';
import { capacitySnapshot } from './capacity.js';
import { authorize, Factory } from './domain/engine.js';
import { runDemo } from './demo.js';
import { startMcp } from './stdio.js';
import { Store } from './storage.js';
import { callTool, createTools } from './tools.js';
import { productionContext } from './production-context.js';
import { startupContext } from './bootstrap.js';

/** CLI and MCP use the same schemas, identity binding and domain authorization. */
export function runCli(args: string[], write: (text: string) => void): void {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    config: { type: 'string' }, db: { type: 'string' }, role: { type: 'string' }, session: { type: 'string' }, project: { type: 'string' }, task: { type: 'string' }, assignment: { type: 'string' },
  } });
  const [command, name, input] = positionals;
  if (command === 'capacity') {
    if (!values.config || !values.role || !values.session || values.db !== undefined || positionals.length !== 1) throw new Error('capacity requires config, role and session; no database or extra arguments');
    const config = loadConfig(values.config);
    authorize(config, { role: values.role, sessionId: values.session }, 'capacity.snapshot');
    write(`${JSON.stringify(capacitySnapshot(config), null, 2)}\n`);
    return;
  }
  if (command === 'context-get' || command === 'status' || command === 'next') {
    if (!values.config || !values.role || !values.project) throw new Error('context-get/status/next requires --config PATH --role ROLE --project PROJECT');
    if (positionals.length !== 1 || values.session !== undefined) throw new Error('Read-only guidance accepts no session or extra arguments');
    const config = loadConfig(values.config);
    const baseline = JSON.parse(startupContext(config, values.role, values.project));
    const scoped = values.task !== undefined || values.assignment !== undefined || command !== 'context-get';
    if (scoped && (!values.db || values.task === '' || values.assignment === '')) throw new Error('Task/status context requires DB and nonempty selectors');
    if (!scoped && values.db !== undefined) throw new Error('Baseline context does not accept DB without TASK/ASSIGNMENT');
    const snapshot = scoped ? productionContext(config, values.role, values.project, values.db!, values.task, values.assignment) : undefined;
    const result = command === 'context-get' ? { ...baseline, ...snapshot && { configuration: values.config, production: snapshot } }
      : { version: 1, kind: command, authority: baseline.authority, reportTo: baseline.reportTo, ...snapshot,
        ...command === 'status' && { tasks: snapshot!.tasks.map(({ id, objective, stage, version, workCycle, revision, stopped, stopReason, owner, nextAction, actions, evidenceRefs }) =>
          ({ id, objective, stage, version, workCycle, revision, stopped, stopReason, owner, nextAction, actions, evidenceRefs })) },
        ...command === 'next' && { tasks: snapshot!.tasks.map(({ id, version, workCycle, revision, owner, nextAction, actions, evidenceRefs }) =>
          ({ id, version, workCycle, revision, owner, nextAction, actions, evidenceRefs })) } };
    const output = JSON.stringify(result, null, command === 'context-get' ? 2 : undefined) + '\n';
    if (Buffer.byteLength(output) > 16384) throw new Error('Context exceeds 16384 bytes; select a TASK/ASSIGNMENT');
    write(output);
    return;
  }
  if (command === 'demo') {
    if (!values.config) throw new Error('demo requires --config PATH');
    write(`${JSON.stringify(runDemo(loadConfig(values.config)), null, 2)}\n`);
    return;
  }
  if (!values.config || !values.db || !values.role || !values.session) throw new Error('Required: --config PATH --db PATH --role ROLE --session SESSION');
  if (command !== 'serve' && command !== 'call' && command !== 'tools') throw new Error('Expected serve, tools, or call TOOL JSON');
  if (command === 'call' && (name === undefined || input === undefined)) throw new Error('call requires a tool name and JSON arguments');
  const config = loadConfig(values.config);
  mkdirSync(dirname(values.db), { recursive: true });
  const store = new Store(values.db);
  let serving = false;
  try {
    const tools = createTools(config, { role: values.role, sessionId: values.session }, new Factory(config, store));
    if (command === 'serve') {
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
