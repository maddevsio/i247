import { z } from 'zod';

const instant = z.iso.datetime();
const position = z.number().int().nonnegative();
const snapshotSchema = z.object({
  since: instant, until: instant, coordinator: z.string().min(1),
  agents: z.array(z.object({
    threadId: z.string().min(1), launchedAt: instant, source: z.string().min(1),
    firstOutput: z.object({ position, at: instant, kind: z.enum(['push', 'decision']) }).nullable(),
    messages: z.array(z.object({ position, recipient: z.string(), kind: z.enum(['question', 'request', 'other']), text: z.string().min(1) })).nullable(),
    receipts: z.array(z.object({ sessionId: z.string(), startedAt: instant, exit: z.number().int().nullable() })).nullable(),
  })),
});

function inPeriod(at: string, since: string, until: string) {
  return Date.parse(at) >= Date.parse(since) && Date.parse(at) < Date.parse(until);
}

/** A one-shot recorded observation; annotations must cite T3 evidence, never inferred prose. */
export function startupFriction(input?: unknown) {
  if (input === undefined) return { agents: [], groups: [], maxQuestions: null,
    reason: 'Supply a recorded startup snapshot through the command sensor. T3 CLI messages omit outbound tool sends and first-push positions; missing observations stay unknown.' };
  const snapshot = snapshotSchema.parse(input);
  if (Date.parse(snapshot.since) >= Date.parse(snapshot.until)) throw new Error('Startup period must have since before until');
  const agents = snapshot.agents.filter(agent => inPeriod(agent.launchedAt, snapshot.since, snapshot.until)).map(agent => {
    const questions = agent.messages?.filter(message => message.recipient === snapshot.coordinator && message.kind !== 'other' &&
      (agent.firstOutput === null || message.position < agent.firstOutput.position)) ?? null;
    const failures = agent.receipts?.filter(receipt => receipt.sessionId === agent.threadId && inPeriod(receipt.startedAt, agent.launchedAt, agent.firstOutput?.at ?? snapshot.until) && receipt.exit !== null && receipt.exit !== 0) ?? null;
    return { threadId: agent.threadId, source: agent.source, firstOutput: agent.firstOutput,
      questions, questionCount: questions?.length ?? null, failedCommands: failures, failedCommandCount: failures?.length ?? null };
  });
  const grouped = new Map<string, Set<string>>();
  for (const agent of agents) for (const question of agent.questions ?? []) {
    const threads = grouped.get(question.text) ?? new Set<string>();
    threads.add(agent.threadId);
    grouped.set(question.text, threads);
  }
  return { since: snapshot.since, until: snapshot.until, agents,
    groups: [...grouped].map(([text, threads]) => ({ text, agents: threads.size, threadIds: [...threads] })),
    maxQuestions: agents.length && agents.every(agent => agent.questionCount !== null) ? Math.max(...agents.map(agent => agent.questionCount!)) : null };
}
