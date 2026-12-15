import { githubEnvironment } from './accounting.js';
import { bytesPerMebibyte } from '../model/byte-units.js';
import { z } from 'zod';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withGithubRequest } from './limits.js';
import { countGithubCall } from './accounting.js';
import { githubRequest } from './request.js';

const parallelReadTimeoutMs = 35_000;
const parallelOutputMebibytes = 4;
const parallelOutputByteLimit = parallelOutputMebibytes * bytesPerMebibyte;

const reply = z.object({ status: z.int().nonnegative(), stdout: z.string(), stderr: z.string() });
const repliesSchema = z.array(reply);
type Reply = z.infer<typeof reply>;
const args = (path: string) => ['api', '--hostname', 'github.com', path, '--include'];

/** Read-only batch: all admissions remain held until the children finish. */
export function parallelGithubReads(paths: string[]) {
  const admit = (index: number): Reply[] => {
    if (index === paths.length) {
      paths.forEach(path => countGithubCall('gh', args(path)));
      return repliesSchema.length(paths.length).parse(JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./parallel-main.js', import.meta.url))], {
        env: githubEnvironment(undefined), input: JSON.stringify(paths), encoding: 'utf8', timeout: parallelReadTimeoutMs, maxBuffer: parallelOutputByteLimit,
      })));
    }
    const request = args(paths[index]);
    return withGithubRequest(githubRequest(request), parallelReadTimeoutMs, () => {
      const replies = admit(index + 1);
      return { ...replies[index], replies };
    }).replies;
  };
  return admit(0).map(reply => {
    if (reply.status !== 0) throw new Error('Concurrent GitHub read unavailable');
    return JSON.parse(reply.stdout.replace(/^HTTP[^\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n/gm, '')) as unknown;
  });
}
