import { model, runtime } from '../v9/shared.ts';
import type { ManagementAudience } from '../../src/runtime/management-facts.js';

export const hostReading = Schema.Struct({
  source: Schema.String,
  observedAt: Schema.String,
  load5: Schema.NullOr(Schema.Number),
  reason: Schema.NullOr(Schema.String),
});

export const roleRoute = Schema.Struct({ role: Schema.String, model });
export const intervals = Schema.Struct({ supervisorWaitMs: Schema.Number, coordinatorWaitMs: Schema.Number });
type RoleCycle = typeof runtime.Type & { run: string; waitMs: number; audience: ManagementAudience; thread: T3Thread };

const nextRoleState = Schema.Struct({
  stopped: Schema.Boolean,
  fact: Schema.NullOr(Schema.Struct({ id: Schema.String, observation: hostReading })),
});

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

export function rolePasses(cycle: RoleCycle) {
  const { audience, run, runtimeRoot, waitMs, thread } = cycle;
  return Effect.gen(function* () {
    const channel = yield* T3.step(`${audience}-channel`, { returns: Schema.String }, Effect.tryPromise(async () => {
      const { roleChannel } = await import(new URL('./management-facts.js', runtimeRoot).href) as typeof import('../../src/runtime/management-facts.js');
      return roleChannel(run, audience);
    }));
    for (let pass = 1; ; pass++) {
      const round = `${audience}-pass-${pass}`;
      let state = yield* observePass(cycle, `${round}-pending`);
      if (state.stopped) return 'STOP is active';
      let reason = state.fact ? 'recorded observation' : 'initial pass';
      if (!state.fact && pass > 1) {
        const signal = yield* T3.wait(`${round}-wait`, { channel, returns: Schema.String, timeout: `${waitMs} millis` });
        state = yield* observePass(cycle, `${round}-after-wait`);
        if (state.stopped) return 'STOP is active';
        const signalled = signal._tag === 'Some';
        if (signalled && !state.fact) continue;
        reason = signalled ? 'addressed signal' : 'timer elapsed';
      }
      const observation = state.fact?.observation ?? (yield* readHost(`${round}-host-load`, runtimeRoot));
      yield* T3.agent(round, {
        thread,
        brief: `Summarize this read-only ${audience} pass. Reason: ${reason}. Observation: ${JSON.stringify({ id: state.fact?.id ?? null, ...observation })}. Do not assign, edit, notify or deliver work.`,
        returns: Schema.Struct({ summary: Schema.String }),
      });
      if (state.fact) yield* acknowledgePass(cycle, `${round}-acknowledge`, state.fact.id);
    }
  });
}
