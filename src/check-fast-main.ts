import { runCheckFast } from './check-fast.js';
process.exitCode = runCheckFast(process.argv[2]) ? 0 : 1;
