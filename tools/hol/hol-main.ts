import { runGate } from './gate.ts';

process.exitCode = runGate(process.env.HOL_REF ?? 'HEAD', process.cwd(), process.env);
