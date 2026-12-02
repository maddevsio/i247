type ManagedRole = { tail: Promise<void>; running: () => Promise<boolean> };
const turns = new WeakMap<T3Thread, ManagedRole>();

export function manageRoleThread(thread: T3Thread, running: () => Promise<boolean>) {
  turns.set(thread, { tail: Promise.resolve(), running });
  return thread;
}

export function roleTurn<Value>(thread: T3Thread, turn: T3Effect<Value>) {
  const role = turns.get(thread);
  if (!role) return turn;
  const acquire = Effect.tryPromise(async () => {
    const previous = role.tail;
    let release!: () => void;
    role.tail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    return release;
  });
  return Effect.acquireUseRelease(acquire, () => Effect.gen(function* () {
    if (!(yield* Effect.tryPromise(role.running))) return yield* T3.stop('STOP is active or management was replaced');
    return yield* turn;
  }), release => Effect.sync(release));
}

export function roleAgent<Value>(name: string, options: { thread: T3Thread; brief: string; returns: T3Codec<Value> }) {
  return roleTurn(options.thread, T3.agent.try(name, options));
}
