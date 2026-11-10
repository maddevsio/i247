import { DatabaseSync } from 'node:sqlite';
import type { FactoryConfig } from './config.js';
import type { Assignment, Task } from './domain/types.js';

/** A snapshot is guidance, never a claim or an authorization token. */
export function productionContext(config: FactoryConfig, role: string, project: string,
  path: string, taskId: string | undefined, assignmentId: string | undefined) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('BEGIN');
    const get = <T>(kind: string, id: string): T | undefined => {
      const row = db.prepare('SELECT value FROM records WHERE kind = ? AND id = ?').get(kind, id);
      return row ? JSON.parse(String(row.value)) as T : undefined;
    };
    const assignment = assignmentId === undefined ? undefined : get<Assignment>('assignment', assignmentId);
    if (assignmentId !== undefined && !assignment) throw new Error('Unknown assignment');
    const selected = taskId ?? assignment?.taskId;
    let tasks: Task[];
    if (selected !== undefined) {
      const task = get<Task>('task', selected);
      if (!task || task.projectId !== project) throw new Error('Unknown task or wrong project');
      if (assignment && (assignment.taskId !== task.id || task.assignmentId !== assignment.id || assignment.status !== 'active'
        || assignment.stage !== task.stage || assignment.role !== role || task.stopped)) throw new Error('Foreign or stale assignment');
      const stage = config.processes[task.processId].stages[task.stage];
      if (role !== config.topology.coordinator && stage.role !== role) throw new Error('Role does not own current stage');
      tasks = [task];
    } else {
      if (!config.roles[role].tools.includes('production.overview')) throw new Error('Overview guidance requires production.overview');
      const terminalStages = Object.entries(config.processes).flatMap(([processId, process]) =>
        Object.entries(process.stages).filter(([, stage]) => stage.role === null).map(([stageId]) => `${processId}/${stageId}`));
      tasks = db.prepare(`SELECT value FROM records WHERE kind = 'task' AND json_extract(value, '$.projectId') = ?
        AND (json_extract(value, '$.stopped') = 1 OR json_extract(value, '$.processId') || '/' || json_extract(value, '$.stage')
          NOT IN (SELECT value FROM json_each(?))) ORDER BY rowid LIMIT 21`)
        .all(project, JSON.stringify(terminalStages)).map(row => JSON.parse(String(row.value)) as Task);
    }
    return { database: path, truncated: tasks.length > 20, tasks: tasks.slice(0, 20).map(task => {
      const stage = config.processes[task.processId].stages[task.stage];
      const current = task.assignmentId ? get<Assignment>('assignment', task.assignmentId) : undefined;
      const actions = Object.entries(stage.transitions).map(([transition, rule]) => {
        const missing = rule.requires.filter(kind => {
          const evidence = task.evidence.findLast(item => item.kind === kind && item.revision === task.revision);
          return !evidence?.passed || (kind === 'acceptance' && evidence.sessionId === task.workAuthor);
        });
        return { transition, to: rule.to, expectedVersion: task.version, missing,
          readiness: 'unverified', requires: rule.requires,
          nextAction: 'Revalidate through the state machine; evidence presence alone does not prove current work-cycle readiness' };
      });
      return { id: task.id, objective: task.title, expectedResult: task.title, stage: task.stage,
        version: task.version, revision: task.revision, stopped: task.stopped, stopReason: task.stopReason,
        owner: { role: stage.role, session: current?.sessionId ?? null }, assignment: current ?? null,
        permittedTools: config.roles[role].tools, actions,
        nextAction: task.stopped ? 'Resolve stop with coordinator' : stage.role === null ? 'Complete'
          : current ? 'Assigned owner reports exact-revision evidence' : 'Claim or launch the stage owner',
        evidenceRefs: (['work', 'check', 'review', 'acceptance'] as const).flatMap(kind => {
          const index = task.evidence.findLastIndex(item => item.kind === kind && item.revision === task.revision);
          const item = task.evidence[index];
          return item ? [{ index, kind, revision: item.revision, passed: item.passed, sessionId: item.sessionId }] : [];
        }),
      };
    }) };
  } finally {
    db.close();
  }
}
