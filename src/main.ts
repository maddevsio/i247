import { runCli } from './cli.js';

await runCli(process.argv.slice(2), (text) => { process.stdout.write(text); });
