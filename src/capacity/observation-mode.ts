import { AsyncLocalStorage } from 'node:async_hooks';

const readOnly = new AsyncLocalStorage<boolean>();

export function withReadOnlyCapacity<T>(observe: () => T): T {
  return readOnly.run(true, observe);
}

export function isReadOnlyCapacity() {
  return readOnly.getStore() === true;
}
