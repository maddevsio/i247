import { randomUUID } from 'node:crypto';
import { evidenceReadiness } from './readiness.js';
import type { Capability, EvidenceKind, FactoryConfig } from '../config.js';
import type { Store } from '../storage.js';
import type { Actor, Assignment, AuditEvent, Evidence, LaunchIntent, Session, Task, VerificationAttempt, VerificationResult } from './types.js';

function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function lookup<T>(items: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(items, key) ? items[key] : undefined;
}

export function authorize(config: FactoryConfig, actor: Actor, tool: Capability): void {
  requireCondition(actor.sessionId.trim() && lookup(config.roles, actor.role)?.tools.includes(tool), `Forbidden: ${tool}`);
}

export class Factory {
  constructor(private readonly config: FactoryConfig, private readonly store: Store) {}

  overview(actor: Actor) {
    authorize(this.config, actor, 'production.overview');
    return {
      tasks: this.store.list<Task>('task'), launches: this.store.list<LaunchIntent>('launch'),
      sessions: this.store.list<Session>('session'), audit: this.store.list<AuditEvent>('audit'),
    };
  }

  createTask(actor: Actor, input: { requestId: string; projectId: string; processId: string; title: string }): Task {
    authorize(this.config, actor, 'task.create');
    return this.store.atomic(() => {
      const previous = this.store.list<Task>('task').find(task => task.requestId === input.requestId);
      if (previous) {
        requireCondition(previous.projectId === input.projectId && previous.processId === input.processId
          && previous.title === input.title, 'Request ID already has a different payload');
        return previous;
      }
      requireCondition(lookup(this.config.projects, input.projectId), 'Unknown project');
      const process = lookup(this.config.processes, input.processId);
      requireCondition(process, 'Unknown process');
      requireCondition(input.requestId.trim() && input.title.trim(), 'Request and title must not be empty');
      const task: Task = { ...input, id: randomUUID(), stage: process.initial, version: 0, activation: 1, workCycle: 1,
        revision: null, workAuthor: null, assignmentId: null, stopped: false, stopReason: null, evidence: [] };
      return this.save(actor, task, 'created');
    });
  }

  claim(actor: Actor, input: { taskId: string }): Assignment {
    authorize(this.config, actor, 'assignment.claim');
    return this.store.atomic(() => {
      const task = this.task(input.taskId);
      this.running(task);
      requireCondition(this.stage(task).role === actor.role, 'Role does not own this stage');
      if (task.assignmentId) {
        const existing = this.store.get<Assignment>('assignment', task.assignmentId)!;
        requireCondition(existing.sessionId === actor.sessionId, 'Stage already claimed');
        this.owned(actor, task);
        return existing;
      }
      const assignment: Assignment = { ...actor, id: randomUUID(), taskId: task.id, stage: task.stage, workCycle: task.workCycle, status: 'active' };
      this.store.put('assignment', assignment.id, assignment);
      task.assignmentId = assignment.id;
      this.save(actor, task, 'claimed');
      return assignment;
    });
  }

  submitWork(actor: Actor, input: { taskId: string; revision: string; summary: string }): Task {
    return this.mutateEvidence(actor, 'work.submit', input.taskId, task => {
      requireCondition(input.revision.trim(), 'Revision must not be empty');
      task.revision = input.revision;
      task.workAuthor = actor.sessionId;
      return { kind: 'work', revision: input.revision, passed: true, detail: input.summary };
    });
  }

  recordCheck(actor: Actor, input: { taskId: string; revision: string; passed: boolean; command: string }): Task {
    return this.revisionEvidence(actor, 'check.record', 'check', input, input.passed, input.command);
  }

  beginVerification(actor: Actor, input: { taskId: string; revision: string; check: string }) {
    authorize(this.config, actor, 'check.run');
    return this.store.atomic(() => {
      const task = this.task(input.taskId);
      this.running(task);
      this.owned(actor, task);
      requireCondition(task.revision === input.revision && task.revision !== null, 'Evidence revision is stale or absent');
      requireCondition(task.evidence.some(item => item.kind === 'work' && item.revision === task.revision && item.workCycle === task.workCycle), 'Current work cycle requires submitted work');
      const project = this.config.projects[task.projectId]!;
      const check = project.verification && lookup(project.verification, input.check);
      requireCondition(check, 'Unknown configured verification check');
      const attempt: VerificationAttempt = { ...input, id: randomUUID(), workCycle: task.workCycle,
        assignmentId: task.assignmentId!, ...actor, status: 'running', result: null, evidenceRecorded: false };
      this.store.put('verification', attempt.id, attempt);
      this.save(actor, task, 'check.started');
      return { attempt, root: project.root, check };
    });
  }

  finishVerification(actor: Actor, id: string, result: VerificationResult): VerificationAttempt {
    authorize(this.config, actor, 'check.run');
    return this.store.atomic(() => {
      const attempt = this.store.get<VerificationAttempt>('verification', id);
      requireCondition(attempt && attempt.role === actor.role && attempt.sessionId === actor.sessionId && attempt.status === 'running', 'Active verification ownership required');
      const task = this.task(attempt.taskId);
      let current = !task.stopped && task.assignmentId === attempt.assignmentId && task.revision === attempt.revision
        && task.workCycle === attempt.workCycle;
      try { this.owned(actor, task); } catch { current = false; }
      attempt.status = 'completed';
      attempt.result = current ? result : { ...result, passed: false, error: 'Task ownership, revision or cycle changed during verification' };
      attempt.evidenceRecorded = current;
      this.store.put('verification', id, attempt);
      if (current) {
        task.evidence.push({ kind: 'check', revision: attempt.revision, workCycle: attempt.workCycle,
          sessionId: actor.sessionId, passed: result.passed, detail: JSON.stringify({ source: 'runner', attemptId: id, ...result }) });
      }
      this.save(actor, task, 'check.completed');
      return attempt;
    });
  }

  recordReview(actor: Actor, input: { taskId: string; revision: string; approved: boolean; summary: string }): Task {
    return this.revisionEvidence(actor, 'review.record', 'review', input, input.approved, input.summary);
  }

  recordAcceptance(actor: Actor, input: { taskId: string; revision: string; accepted: boolean; summary: string }): Task {
    return this.revisionEvidence(actor, 'acceptance.record', 'acceptance', input, input.accepted, input.summary);
  }

  advanceTask(actor: Actor, input: { taskId: string; expectedVersion: number; transition: string }): Task {
    authorize(this.config, actor, 'task.advance');
    return this.store.atomic(() => {
      const task = this.task(input.taskId);
      this.running(task);
      if (actor.role !== this.config.topology.coordinator) this.owned(actor, task);
      requireCondition(task.version === input.expectedVersion, 'Stale task version');
      const transition = lookup(this.stage(task).transitions, input.transition);
      requireCondition(transition, 'Unknown transition');
      const missing = this.readiness(task, input.transition);
      requireCondition(missing.length === 0, `Missing passing ${missing.join(', ')} evidence for current revision and work cycle`);
      const destination = this.config.processes[task.processId]!.stages[transition.to]!;
      if (destination.role && this.config.roles[destination.role]!.tools.includes('work.submit')) task.workCycle++;
      this.endAssignment(task);
      task.stage = transition.to;
      task.activation++;
      return this.save(actor, task, `transition:${input.transition}`);
    });
  }

  requestLaunch(actor: Actor, input: { taskId: string; requestId: string }): LaunchIntent {
    authorize(this.config, actor, 'launch.request');
    return this.store.atomic(() => {
      const task = this.task(input.taskId);
      this.running(task);
      const previous = this.store.list<LaunchIntent>('launch').find(intent => intent.requestId === input.requestId);
      if (previous) {
        requireCondition(previous.taskId === input.taskId, 'Launch request ID already belongs to another task');
        this.currentLaunch(previous, task);
        return previous;
      }
      const role = this.stage(task).role;
      requireCondition(role, 'Terminal stage cannot launch an agent');
      const profile = this.config.roles[role]!.profile;
      const project = this.config.projects[task.projectId]!;
      const intent: LaunchIntent = { ...input, id: randomUUID(), stage: task.stage, activation: task.activation, role,
        profile, ...this.config.profiles[profile]!, projectId: task.projectId, projectRoot: project.root,
        t3ProjectId: project.t3ProjectId ?? null, objective: task.title, context: project.context,
        sessionId: randomUUID(), status: 'pending' };
      this.store.put('launch', intent.id, intent);
      this.save(actor, task, 'launch-requested');
      return intent;
    });
  }

  bindLaunch(actor: Actor, input: { intentId: string; threadId: string; link: string }): LaunchIntent {
    authorize(this.config, actor, 'launch.bind');
    return this.store.atomic(() => {
      const intent = this.store.get<LaunchIntent>('launch', input.intentId);
      requireCondition(intent, 'Unknown launch intent');
      const task = this.task(intent.taskId);
      this.running(task);
      this.currentLaunch(intent, task);
      const existing = this.store.get<Session>('session', intent.sessionId);
      if (existing) {
        requireCondition(existing.threadId === input.threadId && existing.link === input.link, 'Launch already bound to another thread');
        return intent;
      }
      requireCondition(input.threadId.trim() && input.link.startsWith('t3-thread://'), 'A real T3 thread ID and link are required');
      const conflict = this.store.list<Session>('session').find(session => session.threadId === input.threadId);
      requireCondition(!conflict, 'Thread already bound to another session');
      this.store.put('session', intent.sessionId, { sessionId: intent.sessionId, role: intent.role,
        threadId: input.threadId, link: input.link } satisfies Session);
      intent.status = 'bound';
      this.store.put('launch', intent.id, intent);
      this.save(actor, task, 'launch-bound');
      return intent;
    });
  }

  contextProject(actor: Actor, input: { taskId: string }) {
    authorize(this.config, actor, 'context.get');
    const task = this.task(input.taskId);
    if (actor.role !== this.config.topology.coordinator) this.owned(actor, task);
    return this.config.projects[task.projectId]!;
  }

  stopTask(actor: Actor, input: { taskId: string; reason: string }): Task {
    authorize(this.config, actor, 'task.stop');
    return this.store.atomic(() => {
      const task = this.task(input.taskId);
      if (actor.role !== this.config.topology.coordinator) this.owned(actor, task);
      requireCondition(this.stage(task).role !== null, 'Completed task cannot be stopped');
      requireCondition(input.reason.trim(), 'Stop reason must not be empty');
      this.endAssignment(task);
      task.stopped = true;
      task.activation++;
      task.stopReason = input.reason;
      return this.save(actor, task, 'stopped');
    });
  }

  resumeTask(actor: Actor, input: { taskId: string }): Task {
    authorize(this.config, actor, 'task.resume');
    requireCondition(actor.role === this.config.topology.coordinator, 'Only coordinator can resume production');
    return this.store.atomic(() => {
      const task = this.task(input.taskId);
      requireCondition(task.stopped, 'Task is not stopped');
      task.stopped = false;
      task.activation++;
      task.stopReason = null;
      return this.save(actor, task, 'resumed');
    });
  }

  private revisionEvidence(actor: Actor, tool: Capability, kind: EvidenceKind,
    input: { taskId: string; revision: string }, passed: boolean, detail: string): Task {
    return this.mutateEvidence(actor, tool, input.taskId, task => {
      requireCondition(task.revision !== null && task.revision === input.revision, 'Evidence revision is stale or absent');
      requireCondition(task.evidence.some(item => item.kind === 'work' && item.revision === task.revision
        && item.workCycle === task.workCycle), 'Current work cycle requires submitted work');
      if (kind === 'acceptance') requireCondition(task.workAuthor !== actor.sessionId
        && task.evidence.findLast(item => item.kind === 'review' && item.revision === task.revision
          && item.workCycle === task.workCycle)?.sessionId !== actor.sessionId, 'Acceptor must use an independent session');
      if (kind === 'review') requireCondition(task.workAuthor !== actor.sessionId, 'Reviewer must use an independent session');
      return { kind, revision: input.revision, passed, detail };
    });
  }

  private mutateEvidence(actor: Actor, tool: Capability, taskId: string,
    build: (task: Task) => Omit<Evidence, 'sessionId' | 'workCycle'>): Task {
    authorize(this.config, actor, tool);
    return this.store.atomic(() => {
      const task = this.task(taskId);
      this.running(task);
      this.owned(actor, task);
      const evidence = build(task);
      task.evidence.push({ ...evidence, sessionId: actor.sessionId, workCycle: task.workCycle });
      return this.save(actor, task, tool);
    });
  }

  private owned(actor: Actor, task: Task): void {
    const assignment = task.assignmentId ? this.store.get<Assignment>('assignment', task.assignmentId) : undefined;
    requireCondition(assignment && assignment.status === 'active' && assignment.taskId === task.id
      && assignment.stage === task.stage && (assignment.workCycle ?? 1) === task.workCycle && assignment.sessionId === actor.sessionId && assignment.role === actor.role
      && this.stage(task).role === actor.role, 'Active assignment ownership required');
  }

  private task(id: string): Task {
    const task = this.store.get<Task>('task', id);
    requireCondition(task, 'Unknown task');
    task.workCycle ??= 1;
    for (const evidence of task.evidence) evidence.workCycle ??= 1;
    return task;
  }

  readiness(task: Task, transition: string): EvidenceKind[] {
    return evidenceReadiness(task, this.stage(task).transitions[transition]);
  }

  private stage(task: Task) { return this.config.processes[task.processId]!.stages[task.stage]!; }

  private endAssignment(task: Task): void {
    if (task.assignmentId) {
      const assignment = this.store.get<Assignment>('assignment', task.assignmentId)!;
      assignment.status = 'ended';
      this.store.put('assignment', assignment.id, assignment);
    }
    task.assignmentId = null;
  }

  private running(task: Task): void { requireCondition(!task.stopped, 'Task is stopped'); }

  private currentLaunch(intent: LaunchIntent, task: Task): void {
    requireCondition(intent.activation === task.activation, 'Launch belongs to an earlier stage activation');
  }

  private save(actor: Actor, task: Task, action: string): Task {
    task.version++;
    this.store.put('task', task.id, task);
    const event: AuditEvent = { id: randomUUID(), taskId: task.id, action, actor, version: task.version };
    this.store.put('audit', event.id, event);
    return task;
  }
}
