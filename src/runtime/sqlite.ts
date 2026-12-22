export function loadSqlite(): typeof import('node:sqlite') {
  const emitWarning = process.emitWarning;
  // Load synchronously so the filter cannot span unrelated asynchronous work.
  process.emitWarning = (...args: unknown[]) => {
    if (args[0] === 'SQLite is an experimental feature and might change at any time' && args[1] === 'ExperimentalWarning') return;
    Reflect.apply(emitWarning, process, args);
  };
  try { return process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite'); }
  finally { process.emitWarning = emitWarning; }
}
