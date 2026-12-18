import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const genericConsumers = new Set([
  'onboarding/hello.ts', 'onboarding/setup.ts', 'bootstrap/bootstrap.ts',
  'bootstrap/guidance.ts', 'bootstrap/communication.ts', 'bootstrap/render-briefing-compact.ts',
  'cli/command-catalog.ts', 'task/render-task-status.ts', 'task/delegate-start.ts', 'schedules/schedule-inventory.ts',
  'schedules/schedule-cli.ts',
]);

const nativeInstructions = /<actual-(?:T3-thread|Orca-session)-id>|\bt3_thread_(?:launch|send)\b|\bdelegate_task\b|\borchestration worker-start\b|t3-thread:\/\/|\bT3 orchestrator_capabilities\b/;
const callerSelection = /\bcaller(?:\?\.|\.)backend\s*(?:===|!==)\s*['"](?:t3|orca)['"]/;

export function guidanceOwnershipErrors(root: string, sources: string[]) {
  return sources.filter(path => genericConsumers.has(path)).flatMap(path => {
    const source = readFileSync(join(root, 'src', path), 'utf8');
    return nativeInstructions.test(source) || callerSelection.test(source)
      ? [`ADE guidance ownership: src/${path} must use the shared guidance or an owning adapter.`] : [];
  });
}
