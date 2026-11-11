import { runCiPhase } from './ci-runner.ts';
process.exitCode = runCiPhase(process.argv[2]) ? 0 : 1;
