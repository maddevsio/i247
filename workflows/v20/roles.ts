import { model, runtime } from '../v9/shared.ts';
import type { ManagementAudience } from '../../src/runtime/management-facts.js';

export const hostReading = Schema.Struct({
  source: Schema.Literal('host-load'),
  observedAt: Schema.String,
  load5: Schema.NullOr(Schema.Number),
  reason: Schema.NullOr(Schema.String),
});

export const roleRoute = Schema.Struct({ role: Schema.String, model });
export const intervals = Schema.Struct({ supervisorWaitMs: Schema.Number, coordinatorWaitMs: Schema.Number });
export const roleBudget = Schema.Struct({
  workTokens: Schema.Number, reserveTokens: Schema.Number, freshMs: Schema.Number, sourcePath: Schema.String,
});
type RoleCycle = typeof runtime.Type & {
  run: string; waitMs: number; audience: ManagementAudience; thread: T3Thread; contextBudget: typeof roleBudget.Type; sensors: readonly string[];
};

const configurationFact = Schema.Struct({ source: Schema.Literal('configuration'), observedAt: Schema.String, revision: Schema.Number });
const nextRoleState = Schema.Struct({
  stopped: Schema.Boolean,
  revision: Schema.NullOr(Schema.Number),
  fact: Schema.NullOr(Schema.Struct({ id: Schema.String, observation: Schema.Union([hostReading, configurationFact]) })),
});
const sensorReading = Schema.Struct({
  id: Schema.String, status: Schema.String, data: Schema.Unknown,
  reason: Schema.NullOr(Schema.String), thresholds: Schema.Array(Schema.Unknown),
});

export function sensorOperations(runtimeRoot: string) {
  return import(new URL('./management-sensors.js', runtimeRoot).href) as Promise<typeof import('../../src/runtime/management-sensors.js')>;
}

export function observationOperations(runtimeRoot: string) {
  return import(new URL('./management-observation.js', runtimeRoot).href) as Promise<typeof import('../../src/runtime/management-observation.js')>;
}

export function readHost(name: string, runtimeRoot: string) {
  return T3.step(name, { returns: hostReading }, Effect.tryPromise(async () => {
    return (await observationOperations(runtimeRoot)).readManagementHostObservation();
  }));
}

function observePass(cycle: RoleCycle, name: string) {
  return T3.step(name, { returns: nextRoleState }, Effect.tryPromise(async () => {
    return (await observationOperations(cycle.runtimeRoot)).readManagementRolePass(cycle.configPath, cycle.run, cycle.audience);
  }));
}

function acknowledgePass(cycle: RoleCycle, name: string, id: string) {
  return T3.step(name, { returns: Schema.Boolean }, Effect.tryPromise(async () => {
    return (await observationOperations(cycle.runtimeRoot)).acknowledgeManagementRolePass(cycle.configPath, cycle.run, cycle.audience, id);
  }));
}

function readRound(cycle: RoleCycle, round: string, channel: string, pass: number) {
  return Effect.gen(function* () {
    const pending = yield* observePass(cycle, `${round}-pending`);
    if (pending.stopped || pending.fact || pass === 1) {
      return { state: pending, reason: pending.fact ? 'recorded observation' : 'initial pass' };
    }
    const signal = yield* T3.wait(`${round}-wait`, { channel, returns: Schema.String, timeout: `${cycle.waitMs} millis` });
    const state = yield* observePass(cycle, `${round}-after-wait`);
    if (signal._tag === 'None') return { state, reason: 'timer elapsed' };
    return { state, reason: state.fact ? 'addressed signal' : null };
  });
}

const contextReading = Schema.Struct({
  freshness: Schema.String, remaining: Schema.NullOr(Schema.Number), ageMs: Schema.NullOr(Schema.Number),
  observedAt: Schema.NullOr(Schema.String), source: Schema.String, reason: Schema.String,
  workTokens: Schema.Number, reserveTokens: Schema.Number, pause: Schema.Boolean,
});

function roleContext(cycle: RoleCycle, step: string) {
  return Effect.gen(function* () {
    const context = yield* T3.step(step, { returns: contextReading }, Effect.tryPromise(async () => {
      const source = new URL('../sensors/thread-observation/role-budget.js', cycle.runtimeRoot);
      const { readRoleContextBudget } = await import(source.href) as typeof import('../../src/sensors/thread-observation/role-budget.js');
      return readRoleContextBudget(cycle.audience, cycle.thread.threadId, cycle.contextBudget);
    }));
    if (!context.pause) return { context, pauseReason: null };
    const attempt = yield* T3.agent.try(`${step}-notice`, {
      thread: cycle.thread,
      brief: `Pause this role before accepting more work. The latest provider snapshot reports ${context.remaining} tokens remaining, below the work budget of ${context.workTokens} plus a reserve of ${context.reserveTokens}. Confirm receipt and take no further action.`,
      returns: Schema.Struct({ acknowledged: Schema.Literal(true) }),
    });
    const pauseReason = attempt.outcome === 'done' ? 'Role paused for context reserve' : 'Role paused after context notice failed';
    return { context, pauseReason };
  });
}

export function rolePasses(cycle: RoleCycle) {
  const { audience, run, runtimeRoot, thread } = cycle;
  return Effect.gen(function* () {
    const channel = yield* T3.step(`${audience}-channel`, { returns: Schema.String }, Effect.tryPromise(async () => {
      const { roleChannel } = await import(new URL('./management-facts.js', runtimeRoot).href) as typeof import('../../src/runtime/management-facts.js');
      return roleChannel(run, audience);
    }));
    let briefingRevision = 1;
    for (let pass = 1; ; pass++) {
      const round = `${audience}-pass-${pass}`;
      const { state, reason } = yield* readRound(cycle, round, channel, pass);
      if (state.stopped) return 'STOP is active';
      if (reason === null) continue;
      const revision = state.revision;
      if (revision === null) return yield* T3.stop('The active host-load policy revision is unavailable');
      const changed = revision !== briefingRevision;
      if (changed) {
        const beforeBriefing = yield* roleContext(cycle, `${round}-before-briefing-context`);
        if (beforeBriefing.pauseReason) return beforeBriefing.pauseReason;
        yield* T3.agent(`${round}-briefing`, {
          thread,
          brief: `Run Node.js with the verified i247 launcher ${JSON.stringify(cycle.launcherPath)} and arguments briefing --role ${audience} --config ${JSON.stringify(cycle.configPath)} --format json. Set environment variable I247_POLICY_REVISION=${revision} for this invocation. Read the entire result including policyRevision and host-load policy before confirming. Leave actions for a separate step.`,
          returns: Schema.Struct({ briefingRead: Schema.Literal(true), revision: Schema.Literal(revision) }),
        });
        briefingRevision = revision;
      }
      const retained = !changed && state.fact?.observation.source === 'host-load' ? state.fact.observation : undefined;
      const { context, pauseReason } = yield* roleContext(cycle, `${round}-context`);
      if (pauseReason) return pauseReason;
      const observations = yield* T3.step(`${round}-observations`, { returns: Schema.Array(sensorReading) }, Effect.tryPromise(async () => {
        return (await sensorOperations(runtimeRoot)).readManagementSensors(cycle.configPath, revision, audience, cycle.sensors, retained);
      }));
      yield* T3.agent(round, {
        thread,
        brief: `Summarize this read-only ${audience} pass. Reason: ${reason}. Context check: ${context.freshness} (${context.reason}). Pending fact: ${state.fact?.id ?? "none"}. Observations: ${JSON.stringify(observations)}. Do not assign, edit, notify or deliver work.`,
        returns: Schema.Struct({ summary: Schema.String }),
      });
      if (state.fact) yield* acknowledgePass(cycle, `${round}-acknowledge`, state.fact.id);
    }
  });
}
