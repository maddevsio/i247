import { millisecondsPerMinute } from '../model/time-units.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import * as deliveryMarker from '../delivery/delivery-marker.js';
import { readWorkflow, workflowStages } from '../config/workflow.js';
import { projectBoard } from '../board/board.js';
import { sensorConfigSchema } from '../config/sensor-config.js';

type Board = ReturnType<typeof projectBoard>;
const schema = z.object({
  waitingMinutes: z.number(), greenWaiting: z.number(), greenPrs: z.array(z.number()),
  deliveringPrs: z.array(z.number()), decidedWaiting: z.number(), decidedPrs: z.array(z.number()), readyWaiting: z.number(),
  readyIssues: z.array(z.number()).optional(), freeSlots: z.number().nullable(), idleRunners: z.number(), runners: z.number(),
});

/** Pure projection of the board snapshot: no extra CI, runner or task polling. */
export function flowFacts(config: FactoryConfig, board: Board, now = Date.now(), deliveries: { pr: number; head: string }[] = [], workflowAssignments = new Set(board.workflowAssignments)) {

  const project = config;
  const settings = project.sensors?.flow ?? sensorConfigSchema.parse({});
  const workflow = readWorkflow(config, project);
  const stages = workflow ? workflowStages(workflow) : [];
  const old = (timestamp: string) => now - Date.parse(timestamp) > settings.waitingMinutes * millisecondsPerMinute;
  const greenPrs: number[] = [], decidedPrs: number[] = [], deliveringPrs: number[] = [];
  for (const task of board.tasks) {
    const waiting = waitingPull(task, stages, old);
    if (waiting === 'decision') greenPrs.push(task.pr!.number);
    if (waiting === 'delivery') {
      const delivering = deliveries.some(row => row.pr === task.pr!.number && row.head === task.pr!.head);
      (delivering ? deliveringPrs : decidedPrs).push(task.pr!.number);
    }
  }
  const runningJobs = new Set(board.tasks.flatMap(task => (task.ci?.jobs ?? []).filter(job => job.status === 'in_progress').map(job => job.id)));
  const freeSlots = availableSlots(config, board, workflowAssignments);
  const eligibleIssues = board.tasks.filter(task => task.actionable && !task.assignment?.active
    && !workflowAssignments.has(task.issue)).map(task => task.issue);
  const readyIssues = freeSlots !== null && freeSlots > 0 ? eligibleIssues : [];
  return { deliveringPrs, waitingMinutes: settings.waitingMinutes, greenWaiting: greenPrs.length, greenPrs, decidedWaiting: decidedPrs.length, decidedPrs,
    readyWaiting: readyIssues.length, readyIssues,
    eligibleIssues, freeSlots, idleRunners: Math.max(0, project.ci.runners - runningJobs.size), runners: project.ci.runners };
}

function availableSlots(config: FactoryConfig, board: Board, workflowAssignments: Set<number>) {
  const ceiling = config.tasks.maxActive;
  if (ceiling === undefined || board.workflowAssignments === null) return null;
  const active = new Set(workflowAssignments);
  for (const task of board.tasks) {
    if (task.assignment?.active && config.roles[task.assignment.role].permissions.includes('work.submit')) active.add(task.issue);
  }
  return Math.max(0, ceiling - active.size);
}

function waitingPull(task: Board['tasks'][number], stages: ReturnType<typeof workflowStages>, old: (timestamp: string) => boolean) {
  if (!task.pr || !task.readiness || task.ci?.status !== 'success' || !task.ci.run) return;
  const since = [task.ci.run.updated_at, ...task.decisions.flatMap(row => row.decision ? [row.decision.at] : [])].sort().at(-1)!;
  if (!old(since)) return;
  const stage = stages.find(stage => stage.id === task.stage);
  if (stage && 'decision' in stage.owner) {
    const assigned = task.decisionAssignments.some(assignment => assignment.active && assignment.workCycle === task.assignment?.workCycle && stage.criteria.some(row => assignment.scope.includes(row.id)));
    return assigned ? undefined : 'decision';
  }
  if (task.readiness.rows.filter(row => row.requiredForDelivery).every(row => row.verdict === 'passed')) return 'delivery';
}

export function observeFlow(config: FactoryConfig, project: string, workflowAssignments?: Set<number>) {
  return flowFacts(config, projectBoard(config, project), Date.now(), deliveryMarker.localDeliveries(config), workflowAssignments);
}

export const flowSensor = {
  schema,
  read: (config: FactoryConfig, project: string): z.infer<typeof schema> => observeFlow(config, project),
};

/** Runner counts are configured slots less observed running board jobs, not a pool health probe. */
export function flowBrief(data: z.infer<typeof schema>) {
  const refs = (numbers: number[]) => numbers.length ? ` (${numbers.map(number => `#${number}`).join(' ')})` : '';
  const readyIssues = data.readyIssues ?? [];
  const next = readyIssues.length ? ' · Check write conflicts before assignment.' : '';
  return `${data.greenWaiting} PRs green >${data.waitingMinutes}m without decision assignee${refs(data.greenPrs)} · ${data.decidedWaiting} decided not delivering${refs(data.decidedPrs)} · ${data.deliveringPrs.length} delivering${refs(data.deliveringPrs)} · ${data.idleRunners}/${data.runners} runner slots idle (board) · ${data.readyWaiting} ready unassigned${refs(readyIssues)} · ${data.freeSlots ?? 'unknown'} implementer slots free${next}`;
}
