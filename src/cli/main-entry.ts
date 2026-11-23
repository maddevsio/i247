import { transientRetryCommand, waitForAdmission } from '../runtime/retry-command.js';
import { GithubTransient } from '../github/github-limit-error.js';
import { ZodError } from 'zod';
import { withGithubCommand, GithubRateLimit } from '../github/github-process.js';
import { runCli } from './cli.js';
import { GithubReserve, VerbRefusal } from '../model/verb-refusal.js';

export async function runMain(args: string[], entry: string) {
  await withGithubCommand(async () => {
    try {
      await waitForAdmission(() => runCli(args, (text) => { process.stdout.write(text); }));
    } catch (error) {
      const argumentError = error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS_');
      let refusal = error;
      if (argumentError) refusal = new VerbRefusal(error.message);
      else if (error instanceof ZodError) refusal = new VerbRefusal(error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
      if (!(refusal instanceof VerbRefusal)) throw error;
      if (refusal instanceof GithubTransient) refusal.message += `; retry: ${transientRetryCommand(entry)}`;
      process.stderr.write(`${refusal instanceof GithubRateLimit || refusal instanceof GithubReserve || refusal.message.startsWith('GitHub unavailable (') ? "" : "refused: "}${refusal.message.replace(/[\r\n]+/g, ' ')}\n`);
      process.exitCode = 2;
    }
  });
}
