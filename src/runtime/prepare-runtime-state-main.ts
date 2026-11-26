import { VerbRefusal } from '../model/verb-refusal.js';
import { prepareWorkflowState } from './prepare-runtime-state.js';

try {
  await prepareWorkflowState(process.argv[2]);
} catch (error) {
  if (!(error instanceof VerbRefusal)) throw error;
  process.stdout.write(error.message);
  process.exitCode = 1;
}
