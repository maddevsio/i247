import { fileURLToPath } from 'node:url';

/** Replay the selected installation from any cwd, preserving literal operator args. */
export function transientRetryCommand(entry: string) {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  const program = launcher ? [launcher] : [process.execPath, '--import',
    fileURLToPath(new URL('../node_modules/tsx/dist/loader.mjs', entry)), fileURLToPath(entry)];
  const args = process.argv.slice(launcher ? 4 : 2);
  return [...program, ...args].map(value => `'${value.replaceAll("'", "'\\''")}'`).join(' ');
}
