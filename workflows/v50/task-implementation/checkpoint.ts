import { runtime, scope, taskOperations } from '../shared.ts';

const terminalDelivery = Schema.Struct({
  reason: Schema.NullOr(Schema.String), report: Schema.String, notified: Schema.Boolean,
  receipt: Schema.optional(Schema.Struct({ run: Schema.String, name: Schema.String, threadId: Schema.String })),
});
export const candidateProgress = Schema.Struct({
  base: Schema.NullOr(Schema.String), tested: Schema.NullOr(Schema.String),
  runId: Schema.NullOr(Schema.Number), delivery: Schema.Boolean, stage: Schema.optional(Schema.String), terminal: Schema.optional(terminalDelivery),
});
export const savedForRestart = 'Implementation candidate saved for restart';
export type CandidateProgress = typeof candidateProgress.Type;
type Context = typeof runtime.Type & { assignment: typeof scope.Type; stage?: string };

export function checkpoint<T>(name: string, returns: T3Codec<T>, run: (signal: AbortSignal) => Promise<T>) {
  return T3.step(name, { returns }, Effect.tryPromise(run));
}

export function* candidateCheckpoint<T>(input: Context, name: string, returns: T3Codec<T>, run: (signal: AbortSignal) => Promise<T>,
  { progress, finish = false }: { progress?: Omit<CandidateProgress, 'stage' | 'terminal'> & { stage?: string }; finish?: boolean } = {}) {
  if (!input.assignment.run.endsWith(`/issue-${input.assignment.issue}`)) return yield* checkpoint(name, returns, run);
  const result = yield* checkpoint(name, Schema.Union([
    Schema.Struct({ stopped: Schema.Literal(true) }),
    Schema.Struct({ stopped: Schema.Literal(false), value: returns }),
  ]), async signal => {
    const operations = await taskOperations(input.runtimeRoot);
    const saved = input.stage
      ? { base: null, tested: null, runId: null, delivery: false, ...progress, stage: input.stage }
      : progress;
    const save = () => operations.saveQueueCandidateOnStop(input.configPath, input.assignment, saved);
    if (!finish && await save()) return { stopped: true } as const;
    try {
      return { stopped: false, value: await run(signal) } as const;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && error.message === 'STOP is active for this installation.' && await save()) return { stopped: true } as const;
      throw error;
    }
  });
  if (result.stopped) return yield* T3.stop(savedForRestart);
  return result.value;
}
