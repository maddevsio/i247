import { progressProcess } from './progress-process.ts';
process.exitCode = await progressProcess(process.argv[2], process.argv.slice(3));
