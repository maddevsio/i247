import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

function executable(path: string) {
  try { accessSync(path, constants.X_OK); return true; }
  catch { return false; }
}

/** Keep env-node scripts on the same runtime, including npm lifecycle children. */
export function nodeEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const key = Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH';
  return { ...env, [key]: [dirname(process.execPath), env[key]].filter(Boolean).join(delimiter) };
}

/** Resolve standard agent CLI installations without changing explicit host commands. */
export function cliCommand(command: string[]) {
  const name = command[0];
  if (name === 'node') return [process.execPath, ...command.slice(1)];
  if (name === 'npm' || name === 'npx') {
    const directory = dirname(process.execPath);
    const script = process.platform === 'win32' ? join(directory, 'node_modules', 'npm', 'bin', `${name}-cli.js`) : join(directory, name);
    return [process.execPath, script, ...command.slice(1)];
  }
  if (!['t3', 'codex', 'claude'].includes(name)) return command;
  const candidates = (process.env.PATH ?? '').split(delimiter).map(directory => join(directory, name));
  const home = homedir();
  const prefix = process.env.npm_config_prefix || process.env.NPM_CONFIG_PREFIX || join(home, '.npm-global');
  if (name === 't3') candidates.push(join(home, '.t3', 'bin', name));
  candidates.push(join(home, '.local', 'bin', name), join(prefix, 'bin', name), join(prefix, name), join(dirname(process.execPath), name));
  return [candidates.find(executable) ?? name, ...command.slice(1)];
}
