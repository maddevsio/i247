/** Operator-executed T3 policy, not a factory scheduler or execution adapter. */
export const coordinatorPolicy = {
  scope: 'Only arrange a T3 wakeup schedule, reconcile production, advance ready transitions and launch specialists; handle user intervention. Never implement code, perform domain analysis or review specialist work.',
  wakeup: [
    'Create the coordinator wakeup with native T3 schedule tools when coordinating active production. The T3 schedule is only a wakeup; SQLite is the source of truth for production state.',
    'Persist the returned schedule ID together with its owning coordinator thread/session in durable operator coordination context. Inspect and reuse that owner-bound schedule ID on resume; never create a duplicate or take over another owner schedule.',
    'Schedule creation proves registration only, not delivery or receipt of a tick. Explicit user pause, stop or production completion permits cleanup of the owned schedule; verify ownership and the operation result.',
  ],
  events: [
    'On each T3 schedule tick OR agent reply/completion event, read production.overview and reconcile persisted stage, version, exact-revision evidence, readiness, blockers and their owners before acting.',
    'Advance ready configured transitions through the state machine. Route blocked work to its owning specialist; send scope questions and acceptance packets to the configured delivery decision owner within its project scope. A reminder or an agent claim of completion does not establish readiness.',
    'Consume native T3 completion events. A tick never authorizes polling delegate task_status or replacing agent completion events with a local loop.',
  ],
  handoff: 'Launch the needed specialist through native T3 dialogue tools with a short work direction and a reproducible make context-get ROLE=<configured-role> PROJECT=<project> CONFIG=<factory-config> command containing concrete configured selectors. Supply explicit task/assignment/revision references as structured handoff data; version 1 has no TASK selector. Extra task prose is optional and cannot override factory policy.',
  intervention: 'Honor direct user intervention, including pause/stop. Reconcile persisted holds before new work; late ticks or agent replies never resume stopped work without an explicit authorized resume.',
};
