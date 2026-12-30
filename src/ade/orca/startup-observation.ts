import { liveChatOptions } from './live-chat-options.js';
import { z } from 'zod';
import { probe } from '../../onboarding/process.js';

const text = z.string().min(1);
const inventory = z.object({ automations: z.array(z.object({ id: text, name: text, workspaceId: text.nullish() })) });
const timer = z.object({ automation: z.object({
  id: text, bot: z.unknown().optional(), surface: text.nullish(), reuseSession: z.boolean().nullish(), workspaceMode: text.nullish(),
  precheck: z.object({ command: z.string() }).nullish(), nextRunAt: z.int().nonnegative().nullish(),
  workspaceId: text.nullish(), agentId: text.nullish(), rrule: text, timezone: text, prompt: z.string(), enabled: z.boolean(),
}) });
const runs = z.object({ runs: z.array(z.object({
  id: text, automationId: text, status: text, trigger: text, chatSessionId: text.nullable(),
  sessionKind: text.nullish(), workspaceId: text.nullish(),
  outputSnapshot: z.object({ content: z.string() }).nullish(),
})) });
const chat = z.object({ kind: z.literal('chat'), orcaSessionId: text,
  places: z.tuple([z.object({ kind: z.literal('chat'), hostId: z.literal('local'), agent: text, worktreeId: text })]),
});
const worktrees = z.object({ truncated: z.boolean(), worktrees: z.array(z.object({
  id: text, path: text, hostId: text, isArchived: z.boolean(), isBare: z.boolean(),
})) });
const agents = z.object({ truncated: z.boolean(), agents: z.array(z.object({
  kind: text, agent: text.nullish(), orcaSessionId: text.nullish(), worktreeId: text,
})) });
const transcript = z.object({ kind: z.literal('chat'), orcaSessionId: text,
  entries: z.array(z.object({ role: text.optional(), text: z.string().optional() })),
});
const models = z.object({ agent: text, models: z.array(z.object({
  id: text, efforts: z.array(z.object({ value: text })),
})) });
const envelope = z.object({ ok: z.literal(true), result: z.unknown() });
const timeoutMs = 3000;
const modelCatalogTimeoutMs = 15000;

export function inspectOrcaStartup(cli: string) {
  function read<Schema extends z.ZodType>(schema: Schema, args: string[], timeout = timeoutMs): z.infer<Schema> | undefined {
    const raw = probe(cli, [...args, '--environment', 'local', '--json'], process.cwd(), timeout);
    try { return schema.parse(envelope.parse(JSON.parse(raw ?? '')).result); }
    catch { return undefined; }
  }
  return {
    models: (agent: string, workspace: string) => read(models, ['agent', 'models', '--agent', agent, '--worktree', `id:${workspace}`], modelCatalogTimeoutMs),
    worktrees: () => read(worktrees, ['worktree', 'list']),
    inventory: () => read(inventory, ['automations', 'list'])?.automations,
    timer: (id: string) => read(timer, ['automations', 'show', id])?.automation,
    runs: (id: string) => read(runs, ['automations', 'runs', '--id', id])?.runs,
    agents: (workspace: string) => read(agents, ['agent', 'list', '--worktree', `id:${workspace}`]),
    chatOptions: (id: string) => liveChatOptions(cli, id),
    chat: (id: string) => read(chat, ['agent', 'show', id]),
    transcript: (id: string) => read(transcript, ['agent', 'read', id, '--limit', '100']),
    help: (args: string[]) => probe(cli, [...args, '--environment', 'local', '--help'], process.cwd(), timeoutMs),
  };
}
