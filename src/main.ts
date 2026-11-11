import { withGithubCommand, GithubRateLimit } from './github-process.js';
import { runCli } from './cli.js';
import { GithubReserve, VerbRefusal } from './verb-refusal.js';

await withGithubCommand(async () => {
  try {
    await runCli(process.argv.slice(2), (text) => { process.stdout.write(text); });
  } catch (error) {
    if (!(error instanceof VerbRefusal)) throw error;
    process.stderr.write(`${error instanceof GithubRateLimit || error instanceof GithubReserve ? "" : "Refused: "}${error.message.replace(/[\r\n]+/g, ' ')}\n`);
    process.exitCode = 2;
  }
});
