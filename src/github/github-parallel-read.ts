import { z } from 'zod';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withGithubRequest } from './github-limits.js';
import { countGithubCall } from './github-accounting.js';
import { githubRequest } from './github-request.js';

const reply = z.object({ status: z.number().int().nonnegative(), stdout: z.string(), stderr: z.string() });
const repliesSchema = z.tuple([reply, reply, reply]);
type Reply = z.infer<typeof reply>;
const args = (path: string) => ['api', '--hostname', 'github.com', path, '--include'];

/** Fixed read-only batch: all three admissions remain held until the children finish. */
export function parallelGithubReads(paths: [string, string, string]) {
  const admit = (index: number): Reply[] => {
    if (index === paths.length) {
      paths.forEach(path => countGithubCall('gh', args(path)));
      return repliesSchema.parse(JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./github-parallel-main.js', import.meta.url))], {
        input: JSON.stringify(paths), encoding: 'utf8', timeout: 35000, maxBuffer: 4 * 1024 * 1024,
      })));
    }
    const request = args(paths[index]);
    return withGithubRequest(githubRequest(request), 35000, () => {
      const replies = admit(index + 1);
      return { ...replies[index], replies };
    }).replies;
  };
  return admit(0).map(reply => {
    if (reply.status !== 0) throw new Error('Concurrent GitHub read unavailable');
    return JSON.parse(reply.stdout.replace(/^HTTP[^\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n/gm, '')) as unknown;
  });
}
