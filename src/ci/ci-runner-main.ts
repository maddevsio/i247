import { runCiPhase } from './ci-runner.ts';
// Installation consumers need only the stable install adapter, not planning modules.
const phase = process.argv[2];
const passed = phase === 'plan' ? (await import('./ci-plan-runner.ts')).runCiPlan(process.env) : runCiPhase(phase);
process.exitCode = passed ? 0 : 1;
