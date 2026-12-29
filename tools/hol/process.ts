import { spawnSync } from 'node:child_process';
import { requireHol } from './verdict.ts';

const snapshotMaxBytes = 134217728;

type Request = {
  cwd: string; env?: NodeJS.ProcessEnv; timeout: number; reason: string; input?: Buffer;
};

export function execute(command: string, args: string[], { cwd, env, timeout, reason, input }: Request) {
  const result = spawnSync(command, args, {
    cwd, env, input, timeout, shell: false, stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: snapshotMaxBytes,
  });
  requireHol((result.error as NodeJS.ErrnoException | undefined)?.code !== 'ETIMEDOUT', `${reason} timed out`);
  requireHol(!result.error && result.status !== null, `${reason} unavailable`);
  return { output: result.stdout, status: result.status };
}

export function successful(command: string, args: string[], request: Request): Buffer {
  const { output, status } = execute(command, args, request);
  requireHol(status === 0, `${request.reason} failed`);
  return output;
}
