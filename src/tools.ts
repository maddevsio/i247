import { githubUpdateInput, githubDecisionInput, updateGithubTask, recordGithubDecision } from './github-update.js';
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

type ToolDefinition = Omit<FactoryTool, 'execute'> & { execute(config: FactoryConfig, actor: Actor, factory: Factory | undefined, input: unknown): unknown };

function tool<T>(name: Capability, description: string, schema: z.ZodType<T>, action: (config: FactoryConfig, actor: Actor, factory: Factory, input: T) => unknown): ToolDefinition {
  return { name, description, inputSchema: schema, execute: (config, actor, factory, input) => action(config, actor, factory!, schema.parse(input)) };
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

export const toolCatalog = [
  tool('github.update', 'Update only owned pilot state through canonical managed BODY; coordinator may assign/rework, specialists own progress/reconciliation. Never publish operational JSON comments.', githubUpdateInput, (config, actor, _factory, input) => updateGithubTask(config, actor, input)),
  tool('github.decision', 'Record or revoke only your own independently assigned exact-SHA/cycle/scope decision in canonical managed BODY; no actor identity fields in input.', githubDecisionInput, (config, actor, _factory, input) => recordGithubDecision(config, actor, input)),
  tool('production.overview', 'Inspect persisted production state before coordinating the next action.', z.object({}).strict(), (_config, actor, factory) => factory.overview(actor)),
  tool('task.create', 'Create manual tasks with stable request IDs; no external task source is selected.', z.object({ requestId: text, projectId: text, processId: text, title: text }).strict(), (_config, actor, factory, input) => factory.createTask(actor, input)),
  tool('assignment.claim', 'Claim the explicit task under your runtime role/session before performing assigned work.', taskId, (_config, actor, factory, input) => factory.claim(actor, input)),
  tool('work.submit', 'Implement assigned work and report a structured outcome naming its exact revision.', summary, (_config, actor, factory, input) => factory.submitWork(actor, input)),
  tool('check.record', 'Run the real required gate before recording its command and result for that revision; recording does not execute it.', revision.extend({ passed: z.boolean(), command: text }), (_config, actor, factory, input) => factory.recordEvidence(actor, 'check', { ...input, passed: input.passed, detail: input.command })),
  tool('check.run', 'Execute only a configured Make check on its expected clean checkout and exact revision; runner evidence is automatic.', revision.extend({ check: text, checkout: text }), (_config, actor, factory, input) => runVerification(factory, actor, input)),
  tool('review.record', 'Independently review the exact task revision; reject self-review and report concrete findings.', summary.extend({ approved: z.boolean() }), (_config, actor, factory, input) => factory.recordEvidence(actor, 'review', { ...input, passed: input.approved, detail: input.summary })),
  tool('acceptance.record', 'Verify the configured acceptance criteria and evidence for the exact revision before acceptance.', summary.extend({ accepted: z.boolean() }), (_config, actor, factory, input) => factory.recordEvidence(actor, 'acceptance', { ...input, passed: input.accepted, detail: input.summary })),
  tool('task.advance', 'Advance only configured transitions using the observed task version and required current evidence.', taskId.extend({ expectedVersion: z.number().int().nonnegative(), transition: text }), (_config, actor, factory, input) => factory.advanceTask(actor, input)),
  tool('task.stop', 'Honor direct user intervention by recording the stop and ending the assignment.', taskId.extend({ reason: text }), (_config, actor, factory, input) => factory.stopTask(actor, input)),
  tool('task.resume', 'Resume stopped production only under coordinator authority.', taskId, (_config, actor, factory, input) => factory.resumeTask(actor, input)),
  tool('launch.request', 'Persist a launch intent before arranging execution with native T3 dialogue tools.', taskId.extend({ requestId: text }), (_config, actor, factory, input) => factory.requestLaunch(actor, input)),
  tool('launch.bind', 'Bind only an actual returned T3 dialogue; do not fabricate a launch or exactly-once execution.', z.object({ intentId: text, threadId: text, link: z.string().url().startsWith('t3-thread://') }).strict(), (_config, actor, factory, input) => factory.bindLaunch(actor, input)),
  tool('capacity.snapshot', 'Read advisory external command capacity or explicit unknown; never choose a model.', z.object({}).strict(), (config, actor) => {
    authorize(config, actor, 'capacity.snapshot');
    return { ...capacitySnapshot(config), profiles: Object.entries(config.profiles).map(([id, profile]) => ({ id, ...profile, quota: 'unknown' })) };
  }),
  tool('context.get', 'Read declared context on demand through an owned assignment with bounded ranges and source hashes.', taskId.extend({ topic: text, offset: z.number().int().nonnegative(), limit: z.number().int().min(1).max(8192) }), (_config, actor, factory, input) => readContext(factory.contextProject(actor, input), input.topic, input.offset, input.limit)),
];

/** Bind identity once; callers provide only validated operation input. */
function bindTools(config: FactoryConfig, actor: Actor, factory: Factory | undefined, githubOnly: boolean): FactoryTool[] {
  const role = config.roles[actor.role];
  if (!role || !actor.sessionId.trim()) throw new Error('Unknown role or empty session identity');
  return toolCatalog.filter(definition => role.tools.includes(definition.name) && (!githubOnly || definition.name.startsWith('github.')))
    .map(definition => ({ ...definition, execute: (input: unknown) => definition.execute(config, actor, factory, input) }));
}
export function callTool(tools: FactoryTool[], name: string, input: unknown): unknown {
  const selected = tools.find((candidate) => candidate.name === name);
  if (!selected) throw new Error(`Tool unavailable for this identity: ${name}`);
  return selected.execute(input);
}

/** Pilot-only role-bound process; no Store is constructed. */
export function createGithubTools(config: FactoryConfig, actor: Actor): FactoryTool[] {
  return bindTools(config, actor, undefined, true);
}
export function createTools(config: FactoryConfig, actor: Actor, factory: Factory): FactoryTool[] {
  return bindTools(config, actor, factory, false);
}
