// The T3 workflow host injects these globals when it evaluates a scenario.
interface T3Codec<Value> { readonly Type: Value }
type T3Fields = Record<string, T3Codec<unknown>>;
type T3Decoded<Fields extends T3Fields> = { readonly [Key in keyof Fields]: Fields[Key]['Type'] };
interface T3Effect<Value> {
  [Symbol.iterator](): Generator<T3Effect<unknown>, Value, unknown>;
}
type T3Exit<Value> = T3Effect<Value> & ({ readonly _tag: 'Success'; readonly value: Value } | { readonly _tag: 'Failure' });
interface T3Definition<Input, Result> {
  readonly name: string;
  readonly version: number;
  readonly payload: T3Codec<Input>;
  readonly result: Result;
}

declare const Schema: {
  Array<Value>(codec: T3Codec<Value>): T3Codec<readonly Value[]>;
  Unknown: T3Codec<unknown>;
  String: T3Codec<string>;
  Number: T3Codec<number>;
  Boolean: T3Codec<boolean>;
  Literal<Value extends string | number | boolean>(value: Value): T3Codec<Value>;
  Union<Codecs extends readonly T3Codec<unknown>[]>(codecs: Codecs): T3Codec<Codecs[number]['Type']>;
  Struct<Fields extends T3Fields>(fields: Fields): T3Codec<T3Decoded<Fields>> & { readonly fields: Fields };
  NullOr<Value>(codec: T3Codec<Value>): T3Codec<Value | null>;
  optional<Value>(codec: T3Codec<Value>): T3Codec<Value | undefined>;
};
type T3Option<Value> = { readonly _tag: 'None' } | { readonly _tag: 'Some'; readonly value: Value };
type T3RunContext = { readonly id: string };
declare const Effect: {
  fn<Input, Value>(body: (input: Input) => Generator<T3Effect<unknown>, Value, unknown>): (input: Input) => T3Effect<Value>;
  fn<Input, Value>(body: (input: Input, context: T3RunContext) => Generator<T3Effect<unknown>, Value, unknown>): (input: Input, context: T3RunContext) => T3Effect<Value>;
  acquireUseRelease<Resource, Value>(acquire: T3Effect<Resource>, use: (resource: Resource) => T3Effect<Value>, release: (resource: Resource) => T3Effect<void>): T3Effect<Value>;
  sync<Value>(run: () => Value): T3Effect<Value>;
  gen<Value>(body: () => Generator<T3Effect<unknown>, Value, unknown>): T3Effect<Value>;
  all(effects: readonly T3Effect<unknown>[], options: { concurrency: 'unbounded' }): T3Effect<unknown[]>;
  forkChild<Value>(effect: T3Effect<Value>, options: { startImmediately: boolean }): T3Effect<unknown>;
  awaitAllChildren<Value>(effect: T3Effect<Value>): T3Effect<Value>;
  exit<Value>(effect: T3Effect<Value>): T3Effect<T3Exit<Value>>;
  tryPromise<Value>(run: (signal: AbortSignal) => Promise<Value>): T3Effect<Value>;
};
interface T3Thread {
  threadId: string;
  environment?: string;
}
type T3AgentTarget = { thread: T3Thread } | {
  project: string;
  title: string;
  model: { instanceId: string; model: string };
  workspace?: { type: 'worktree'; baseRef: string; branch: string; startFromOrigin: boolean };
};

type T3AgentOptions<Value> = T3AgentTarget & { brief: string; returns: T3Codec<Value> };
type T3AgentResult<Value> = { thread: T3Thread; value: Value };
type T3AgentAttempt<Value> = ({ outcome: 'done' } & T3AgentResult<Value>) | { outcome: 'failed'; reason: string; thread?: T3Thread };

declare const T3: {
  workflow<Input, Result>(name: string, options: { version: number; payload: T3Codec<Input> }, run: (input: Input, context: T3RunContext) => T3Effect<Result>): T3Definition<Input, Result>;
  step<Value>(name: string, options: { returns: T3Codec<Value> }, effect: T3Effect<Value>): T3Effect<Value>;
  invoke<Input, Result>(name: string, workflow: T3Definition<Input, Result>, input: Input, options: { key: string }): T3Effect<
    { outcome: 'completed'; value: Result } | { outcome: 'stopped' | 'skipped' | 'cancelled'; reason: string }
  >;
  agent: {
    <Value>(name: string, options: T3AgentOptions<Value>): T3Effect<T3AgentResult<Value>>;
    try<Value>(name: string, options: T3AgentOptions<Value>): T3Effect<T3AgentAttempt<Value>>;
  };
  wait<Value>(name: string, options: { returns: T3Codec<Value>; timeout: string; channel?: string }): T3Effect<T3Option<Value>>;
  title(value: string): T3Effect<void>;
  stop(reason: string): T3Effect<never>;
};
