import { runCli } from './cli.js';

runCli(process.argv.slice(2), (text) => { process.stdout.write(text); });
