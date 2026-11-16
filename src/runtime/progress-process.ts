import { cliCommand, nodeEnvironment } from './cli-command.ts';
import { spawn } from 'node:child_process';
import { commandWaiting, withPhaseProgress } from '../platform/command-progress.ts';

/** Async child ownership keeps heartbeats alive even when the invoking process is synchronous. */
export function progressProcess(command: string, args: string[]): Promise<number> {
  return withPhaseProgress(command, () => new Promise<number>((resolve, reject) => {
    commandWaiting({ what: `${command} ${args[0]}` });
    const resolved = cliCommand([command, ...args]);
    const child = spawn(resolved[0], resolved.slice(1), { stdio: 'inherit', env: nodeEnvironment() });
    child.once('error', reject);
    child.once('exit', code => { resolve(code ?? 1); });
  }));
}
