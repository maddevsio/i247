import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { loadSqlite } from '../../src/runtime/sqlite.js';

it.each([false, true])('restores warning handling after the local SQLite load fails=%s', fail => {
  const emit = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
  const message = 'SQLite is an experimental feature and might change at any time';
  const load = vi.spyOn(process, 'getBuiltinModule').mockImplementation(id => {
    expect(id).toBe('node:sqlite');
    process.emitWarning(message, 'ExperimentalWarning');
    process.emitWarning(message, 'DeprecationWarning');
    process.emitWarning('Other warning', 'ExperimentalWarning');
    if (fail) throw new Error('load failed');
    return { DatabaseSync };
  });
  try {
    if (fail) expect(loadSqlite).toThrow('load failed');
    else expect(loadSqlite().DatabaseSync).toBe(DatabaseSync);
    expect(process.emitWarning).toBe(emit);
    expect(emit.mock.calls).toEqual([[message, 'DeprecationWarning'], ['Other warning', 'ExperimentalWarning']]);
  } finally {
    load.mockRestore();
    emit.mockRestore();
  }
});
