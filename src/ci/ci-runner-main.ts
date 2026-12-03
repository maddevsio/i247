import { runCiPhase } from './ci-runner.ts';
// Special phases have their own entry points and require no installed dependencies.
const phase = process.argv[2];
let passed: boolean;
if (phase === 'main-push') passed = (await import('./ci-main-push.ts')).runMainPush(process.env);
else if (phase === 'plan') passed = (await import('./ci-plan-runner.ts')).runCiPlan(process.env);
else passed = runCiPhase(phase);
process.exitCode = passed ? 0 : 1;
