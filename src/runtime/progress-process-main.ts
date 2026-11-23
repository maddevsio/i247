import { progressProcess } from './progress-process.ts';
const [, , command, ...args] = process.argv;
process.exitCode = await progressProcess(command, args);
