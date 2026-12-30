import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { cliCommand, nodeEnvironment } from '../../runtime/cli-command.js';

const selection = z.object({ instanceId: z.string().min(1), model: z.string().min(1), options: z.unknown().optional() });

/** The native configure command is observational when invoked without selection flags. */
export async function readEffectiveT3Profile(home: string, threadId: string) {
  const [file, ...prefix] = cliCommand([process.env.T3CODE_CLI_PATH || 't3']);
  try {
    const { stdout } = await promisify(execFile)(file,
      [...prefix, 'thread', 'configure', '--base-dir', home, '--json', threadId],
      { env: nodeEnvironment(), encoding: 'utf8', timeout: 10000, maxBuffer: 65536, windowsHide: true });
    return selection.safeParse(JSON.parse(stdout)).data;
  } catch {
    return undefined;
  }
}
