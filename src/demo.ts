import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FactoryConfig } from './config.js';
import { Factory } from './domain/engine.js';
import type { Task } from './domain/types.js';
import { Store } from './storage.js';
import { callTool, createTools } from './tools.js';

/** Exercise the documented sample process through the same tools exposed through the CLI. */
export function runDemo(config: FactoryConfig): unknown {
  const directory = mkdtempSync(join(tmpdir(), 'project-24-7-demo-'));
  const store = new Store(join(directory, 'factory.sqlite'));
  try {
    const factory = new Factory(config, store);
    const invoke = (role: string, name: string, input: unknown) => callTool(createTools(config, { role, sessionId: `demo-${role}` }, factory), name, input);
    let task = invoke('coordinator', 'task.create', { requestId: 'demo', projectId: 'sample', processId: 'feature', title: 'Demonstrate verified delivery' }) as Task;
    const stages = [
      { role: 'implementer', tool: 'work.submit', evidence: { summary: 'Implementation delivered' }, transition: 'submit' },
      { role: 'reviewer', tool: 'review.record', evidence: { approved: true, summary: 'Independent review passed' }, transition: 'approve' },
      { role: 'acceptor', tool: 'acceptance.record', evidence: { accepted: true, summary: 'Acceptance criteria met' }, transition: 'finish' },
    ];
    const revision = 'demo-revision-1';
    for (const stage of stages) {
      invoke(stage.role, 'assignment.claim', { taskId: task.id });
      task = invoke(stage.role, stage.tool, { taskId: task.id, revision, ...stage.evidence }) as Task;
      if (stage.role === 'implementer') {
        task = invoke(stage.role, 'check.record', { taskId: task.id, revision, passed: true, command: 'demo verification fixture (no external command executed)' }) as Task;
      }
      task = invoke('coordinator', 'task.advance', { taskId: task.id, expectedVersion: task.version, transition: stage.transition }) as Task;
    }
    return { task, production: invoke('coordinator', 'production.overview', {}) };
  } finally {
    store.close();
    rmSync(directory, { recursive: true });
  }
}
