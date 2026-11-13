import { spawn } from 'node:child_process';
import { commandWaiting, withPhaseProgress } from '../cli/command-progress.ts';

/** Async child ownership keeps heartbeats alive even when the invoking process is synchronous. */
export function progressProcess(command: string, args: string[]): Promise<number> {
  return withPhaseProgress(command, () => new Promise<number>((resolve, reject) => {
    commandWaiting({ what: `${command} ${args[0]}` });
    const child = spawn(command, args, { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => { resolve(code ?? 1); });
  }));
}
