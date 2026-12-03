import { model } from '../shared.ts';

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
export function sensorOperations(runtimeRoot: string) {
  return import(new URL('./management-sensors.js', runtimeRoot).href) as Promise<typeof import('../../../src/runtime/management-sensors.js')>;
}

export function observationOperations(runtimeRoot: string) {
  return import(new URL('./management-observation.js', runtimeRoot).href) as Promise<typeof import('../../../src/runtime/management-observation.js')>;
}

export function readHost(name: string, runtimeRoot: string) {
  return T3.step(name, { returns: hostReading }, Effect.tryPromise(async () => {
    return (await observationOperations(runtimeRoot)).readManagementHostObservation();
  }));
}

export const pendingQuestion = Schema.Struct({ id: Schema.String, issue: Schema.Number, report: Schema.String, status: Schema.String });
