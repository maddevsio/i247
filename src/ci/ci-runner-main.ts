import { runCiPhase } from './ci-runner.ts';
// Special phases have their own entry points and require no installed dependencies.
const phase = process.argv[2];
const passed = phase === 'main-push' ? (await import('./ci-main-push.ts')).runMainPush(process.env) : phase === 'plan' ? (await import('./ci-plan-runner.ts')).runCiPlan(process.env) : runCiPhase(phase);
process.exitCode = passed ? 0 : 1;
