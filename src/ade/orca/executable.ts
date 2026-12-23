import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

function executable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch { return false; }
}

export function orcaExecutable(env: NodeJS.ProcessEnv) {
  const onPath = (name: string) => (env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => resolve(dir, name));
  const linux = process.platform === 'linux';
  const override = env.ORCA_CLI_COMMAND?.trim();
  const explicit = override && !(linux && override === 'orca') ? explicitCandidates(override, onPath) : [];
  const shim = join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'orca', 'linux-orca-cli-shim', 'orca-ide');
  const mac = process.platform === 'darwin'
    ? [...onPath('orca'), '/Applications/Orca.app/Contents/Resources/bin/orca']
    : [];
  return [...explicit, ...onPath('orca-ide'), ...mac, ...(linux ? [shim] : [])].find(executable);
}

function explicitCandidates(override: string, onPath: (name: string) => string[]) {
  return override.includes('/') ? [resolve(override)] : onPath(override);
}
