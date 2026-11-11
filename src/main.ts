import { runCli } from './cli.js';
import { VerbRefusal } from './verb-refusal.js';

try {
  await runCli(process.argv.slice(2), (text) => { process.stdout.write(text); });
} catch (error) {
  if (!(error instanceof VerbRefusal)) throw error;
  process.stderr.write(`Refused: ${error.message.replace(/[\r\n]+/g, ' ')}\n`);
  process.exitCode = 2;
}
