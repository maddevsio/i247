import { GithubTransient } from './github-limit-error.js';
import { ZodError } from 'zod';
import { withGithubCommand, GithubRateLimit } from './github-process.js';
import { runCli } from './cli.js';
import { GithubReserve, VerbRefusal } from './verb-refusal.js';

await withGithubCommand(async () => {
  try {
    await runCli(process.argv.slice(2), (text) => { process.stdout.write(text); });
  } catch (error) {
    const argumentError = error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS_');
    const refusal = argumentError ? new VerbRefusal(error.message) : error instanceof ZodError ? new VerbRefusal(error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')) : error;
    if (!(refusal instanceof VerbRefusal)) throw error;
    if (refusal instanceof GithubTransient) refusal.message += `; retry: node --import tsx src/main.ts ${process.argv.slice(2).map(arg => `'${arg.replaceAll("'", "'\\''")}'`).join(' ')}`;
    process.stderr.write(`${refusal instanceof GithubRateLimit || refusal instanceof GithubReserve || refusal.message.startsWith('GitHub unavailable (') ? "" : "refused: "}${refusal.message.replace(/[\r\n]+/g, ' ')}\n`);
    process.exitCode = 2;
  }
});
