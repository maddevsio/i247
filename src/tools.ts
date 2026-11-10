import { createHash } from 'node:crypto';
import { openSync, closeSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { Capability, FactoryConfig } from './config.js';
import { runVerification } from './verification.js';
import { capacitySnapshot } from './capacity.js';
import { authorize, Factory } from './domain/engine.js';
import type { Actor } from './domain/types.js';

const text = z.string().trim().min(1).max(4096);
const taskId = z.object({ taskId: text }).strict();
const revision = taskId.extend({ revision: text });
const summary = revision.extend({ summary: text });

export interface FactoryTool {
  name: Capability;
  description: string;
  inputSchema: z.ZodType;
  execute(input: unknown): unknown;
}

function tool<T>(name: Capability, description: string, schema: z.ZodType<T>, action: (input: T) => unknown): FactoryTool {
  return { name, description, inputSchema: schema, execute: (input) => action(schema.parse(input)) };
}

function inside(root: string, target: string): void {
  const path = relative(root, target);
  if (isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) {
    throw new Error('Context pointer escapes the project root');
  }
}

function readContext(project: FactoryConfig['projects'][string], topic: string, offset: number, limit: number): unknown {
  const pointer = project.context[topic];
  if (pointer === undefined) throw new Error(`Unknown context topic: ${topic}`);
  const root = realpathSync(project.root);
  const path = resolve(root, pointer);
  inside(root, path);
  const actual = realpathSync(path);
  inside(root, actual);
  const file = openSync(actual, 'r');
  try {
    const hash = createHash('sha256');
    const chunk = Buffer.alloc(8192);
    const selection = Buffer.alloc(limit);
    let size = 0;
    let selected = 0;
    let count: number;
    while ((count = readSync(file, chunk, 0, chunk.length, null)) > 0) {
      const bytes = chunk.subarray(0, count);
      hash.update(bytes);
      const start = Math.max(0, offset - size);
      const end = Math.min(count, offset + limit - size);
      if (end > start) selected += bytes.copy(selection, selected, start, end);
      size += count;
    }
    return { topic, version: hash.digest('hex'), offset, bytes: selected, totalBytes: size,
      content: selection.subarray(0, selected).toString('utf8'), nextOffset: offset + selected < size ? offset + selected : null };
  } finally {
    closeSync(file);
  }
}

/** The operator binds this identity when starting the process; calls cannot supply another role or session. */
export function createTools(config: FactoryConfig, actor: Actor, factory: Factory): FactoryTool[] {
  const role = config.roles[actor.role];
  if (!role || !actor.sessionId.trim()) throw new Error('Unknown role or empty session identity');
  const definitions: FactoryTool[] = [
    tool('production.overview', 'Read current tasks, assignments and linked T3 dialogues.', z.object({}).strict(), () => factory.overview(actor)),
    tool('task.create', 'Register manual intake idempotently; task-source adapters remain separate.', z.object({ requestId: text, projectId: text, processId: text, title: text }).strict(), (input) => factory.createTask(actor, input)),
    tool('assignment.claim', 'Claim the current stage for this role and session atomically.', taskId, (input) => factory.claim(actor, input)),
    tool('work.submit', 'Submit implementation evidence for an exact code revision.', summary, (input) => factory.submitWork(actor, input)),
    tool('check.record', 'Record checks for the current revision; this records evidence, not command execution.', revision.extend({ passed: z.boolean(), command: text }), (input) => factory.recordCheck(actor, input)),
    tool('check.run', 'Execute a configured Make verification on the expected clean checkout and exact revision.', revision.extend({ check: text, checkout: text }), (input) => runVerification(factory, actor, input)),
    tool('review.record', 'Submit independent review of the exact current revision.', summary.extend({ approved: z.boolean() }), (input) => factory.recordReview(actor, input)),
    tool('acceptance.record', 'Submit acceptance evidence for the current revision.', summary.extend({ accepted: z.boolean() }), (input) => factory.recordAcceptance(actor, input)),
    tool('task.advance', 'Apply a configured transition after checking its evidence and optimistic version.', taskId.extend({ expectedVersion: z.number().int().nonnegative(), transition: text }), (input) => factory.advanceTask(actor, input)),
    tool('task.stop', 'Stop work after direct human intervention and end the active assignment.', taskId.extend({ reason: text }), (input) => factory.stopTask(actor, input)),
    tool('task.resume', 'Resume a stopped task under coordinator authority.', taskId, (input) => factory.resumeTask(actor, input)),
    tool('launch.request', 'Persist an idempotent T3 launch intent; the coordinator executes it with T3 MCP.', taskId.extend({ requestId: text }), (input) => factory.requestLaunch(actor, input)),
    tool('launch.bind', 'Register the actual top-level T3 dialogue returned by T3.', z.object({ intentId: text, threadId: text, link: z.string().url().startsWith('t3-thread://') }).strict(), (input) => factory.bindLaunch(actor, input)),
    tool('capacity.snapshot', 'Read advisory external command capacity or explicit unknown; never choose a model.', z.object({}).strict(), () => {
      authorize(config, actor, 'capacity.snapshot');
      return { ...capacitySnapshot(config), profiles: Object.entries(config.profiles).map(([id, profile]) => ({ id, ...profile, quota: 'unknown' })) };
    }),
    tool('context.get', 'Read a bounded byte range of an allowed project context file and its SHA-256 version.', taskId.extend({ topic: text, offset: z.number().int().nonnegative(), limit: z.number().int().min(1).max(8192) }), (input) => readContext(factory.contextProject(actor, input), input.topic, input.offset, input.limit)),
  ];
  return definitions.filter((definition) => role.tools.includes(definition.name));
}

export function callTool(tools: FactoryTool[], name: string, input: unknown): unknown {
  const selected = tools.find((candidate) => candidate.name === name);
  if (!selected) throw new Error(`Tool unavailable for this identity: ${name}`);
  return selected.execute(input);
}
