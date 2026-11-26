import { dirname, resolve } from 'node:path';
import { VerbRefusal } from '../model/verb-refusal.js';
import { prepareWorkflowState } from './prepare-runtime-state.js';

try {
  const release = resolve(dirname(process.argv[1]), '..', '..');
  await prepareWorkflowState(process.argv[2], release);
} catch (error) {
  if (!(error instanceof VerbRefusal)) throw error;
  process.stdout.write(error.message);
  process.exitCode = 1;
}
