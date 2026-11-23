/** Simulate a dependency that can throw arbitrary JavaScript values across its boundary. */
export function throwExternalFailure(failure: unknown): never {
  throw failure;
}
