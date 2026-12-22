import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const genericConsumers = new Set([
  'onboarding/hello.ts', 'onboarding/setup.ts', 'bootstrap/bootstrap.ts',
  'bootstrap/guidance.ts', 'bootstrap/communication.ts', 'bootstrap/render-briefing-compact.ts',
  'cli/command-catalog.ts', 'task/render-task-status.ts', 'task/delegate-start.ts', 'schedules/schedule-inventory.ts',
  'schedules/schedule-cli.ts',
]);

// Startup owns behavior routing, including the legacy host selection. Its prose is still adapter-owned.
const startupConsumers = new Set(['onboarding/start.ts', 'onboarding/startup-factory.ts']);

const nativeInstructions = /<actual-(?:T3-thread|Orca-session)-id>|\bt3_thread_(?:launch|send)\b|\bdelegate_task\b|\borchestration worker-start\b|t3-thread:\/\/|\bT3 orchestrator_capabilities\b|i247 startup --ade (?:orca|t3)\b|Recorded Orca chat\b/;
const callerSelection = /\bcaller(?:\?\.|\.)backend\s*(?:===|!==)\s*['"](?:t3|orca)['"]/;

export function guidanceOwnershipErrors(root: string, sources: string[]) {
  return sources.filter(path => (genericConsumers.has(path) || startupConsumers.has(path))).flatMap(path => {
    const source = readFileSync(join(root, 'src', path), 'utf8');
    return nativeInstructions.test(source) || (genericConsumers.has(path) && callerSelection.test(source))
      ? [`ADE guidance ownership: src/${path} must use the shared guidance or an owning adapter.`] : [];
  });
}
