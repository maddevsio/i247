import { runMain } from './cli/main-entry.js';

const [, , ...args] = process.argv;
await runMain(args, import.meta.url);
