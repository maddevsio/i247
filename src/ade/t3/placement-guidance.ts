import { z } from 'zod';
import type { FactoryConfig } from '../../config/config.js';
import { readT3Thread } from './thread.js';

const child = z.object({ thread: z.object({ threadId: z.string(), parentThreadId: z.string().min(1), relationshipToParent: z.literal('subagent') }) });

function observeParent(config: FactoryConfig, sessionId: string) {
  const command = config.scheduling?.command;
  if (!command) return;
  try {
    const { thread } = child.parse(readT3Thread(command, sessionId, 0));
    if (thread.threadId === sessionId) return thread.parentThreadId;
  } catch { /* Read failure leaves the actual parent unobserved. */ }
}

export function t3PlacementReadback(config: FactoryConfig, parentRole: string, task: string, sessionId: string) {
  const parent = observeParent(config, sessionId);
  if (!parent) return {
    next: `${parentRole}: read the T3 child receipt for ${sessionId} to observe its actual parent thread ID and confirm the launch was for task #${task}, then run state bind.`,
    nextCommand: null,
  };
  return { parent, verify: `Verify task #${task} against the T3 launch receipt for ${sessionId}`, source: `T3 thread show ${sessionId} and its launch receipt` };
}
