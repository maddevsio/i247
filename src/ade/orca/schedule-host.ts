import { isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import { orcaExecutable } from './executable.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

const terminal = new Set(['completed', 'failed', 'cancelled', 'skipped_precheck', 'skipped']);
const commandTimeoutMs = 10_000;
const text = z.string().min(1);
const instant = z.int().nonnegative();
const automation = z.object({
  id: text, name: text, enabled: z.boolean(), rrule: text, prompt: text, timezone: text,
  nextRunAt: instant.nullable(),
  bot: z.object({ botId: text, runsIn: text, chat: z.object({ sessionId: text }) }).optional(),
  precheck: z.object({ command: text }).nullable(),
});
const run = z.object({ id: text, automationId: text, status: text, trigger: text,
  scheduledFor: instant.nullable(), chatSessionId: text.nullable() });
const bot = z.object({ id: text, name: text, paused: z.boolean() });
const chat = z.object({ id: text, closed: z.boolean() });

const invalidArgument = z.object({ ok: z.literal(false), error: z.object({ code: z.literal('invalid_argument'), message: text }) });
export class OrcaInvalidSchedule extends VerbRefusal {}

const envelopeSchema = z.object({ ok: z.literal(true), result: z.unknown() });
const automationsSchema = z.object({ automations: z.array(z.object({ id: text, name: text })) });
const automationSchema = z.object({ automation });
const runsSchema = z.object({ runs: z.array(run) });
const botsSchema = z.object({ bots: z.array(bot) });
const chatsSchema = z.object({ chats: z.array(chat) });
const createdSchema = z.object({ automation: z.object({ id: text }) });
const editSchema = z.object({ automation: z.object({ id: text }) });
const verbComponents = 2;

export type OrcaAutomation = z.infer<typeof automation>;

/** A scheduled invocation must use its exact executable or refuse before any host call. */
export function orcaScheduleExecutable(requirePin = false) {
  const pin = process.env.ORCA_CLI_COMMAND;
  if (requirePin && !pin) throw new VerbRefusal('Orca scheduled admission requires its absolute ORCA_CLI_COMMAND pin');
  const cli = orcaExecutable(process.env);
  if (pin && (!isAbsolute(pin) || pin !== cli)) {
    throw new VerbRefusal('Local Orca CLI unavailable at the exact ORCA_CLI_COMMAND pin; verify and repin the disabled timer');
  }
  if (!cli) throw new VerbRefusal('Local Orca CLI unavailable; register orca-ide and retry');
  return cli;
}

function scheduleDiagnostic(stdout: string) {
  try {
    const result = invalidArgument.safeParse(JSON.parse(stdout));
    if (!result.success) return;
    const { message } = result.data.error;
    if (/^(Invalid automation trigger:|Unknown time zone )/.test(message)) return message;
  } catch { /* An unreadable failure may be a lost response. */ }
}

function host<Schema extends z.ZodType>(args: string[], schema: Schema, preserveScheduleRefusal = false): z.infer<Schema> {
  const cli = orcaScheduleExecutable();
  const result = spawnSync(cli, [...args, '--environment', 'local', '--json'], {
    encoding: 'utf8', timeout: commandTimeoutMs, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (preserveScheduleRefusal && result.status !== 0) {
    const diagnostic = scheduleDiagnostic(result.stdout);
    if (diagnostic) throw new OrcaInvalidSchedule(diagnostic);
  }
  try {
    if (result.status === 0) {
      const envelope = envelopeSchema.parse(JSON.parse(result.stdout));
      return schema.parse(envelope.result);
    }
  } catch { /* Do not infer host state from malformed output. */ }
  throw new VerbRefusal(`Orca ${args.slice(0, verbComponents).join(' ')} result unavailable; inspect exact host records before retrying`);
}

export function orcaAutomations() {
  return host(['automations', 'list'], automationsSchema).automations;
}

export function orcaAutomation(id: string) {
  const result = host(['automations', 'show', id], automationSchema).automation;
  if (result.id !== id) throw new VerbRefusal('Orca automation readback returned a different ID');
  return result;
}

export function orcaRuns(id: string) {
  const { runs } = host(['automations', 'runs', '--id', id], runsSchema);
  if (runs.some(run => run.automationId !== id)) throw new VerbRefusal('Orca run history returned a different automation ID');
  return runs;
}

export function orcaTarget(sessionId: string) {
  const { bots } = host(['bot', 'list'], botsSchema);
  const matches = bots.filter(bot => {
    if (bot.paused) return false;
    const { chats } = host(['bot', 'chats', '--bot', bot.name], chatsSchema);
    return chats.some(chat => chat.id === sessionId && !chat.closed);
  });
  if (matches.length !== 1) throw new VerbRefusal('Orca binding does not identify exactly one open bot chat; verify bot chats and the role binding');
  return matches[0];
}

export function createOrcaAutomation(args: string[]) {
  return host(['automations', 'create', '--disabled', ...args], createdSchema, true).automation.id;
}

export function setOrcaEnabled(id: string, enabled: boolean) {
  return host(['automations', 'edit', id, enabled ? '--enabled' : '--disabled'], editSchema);
}

export function unresolvedOrcaRun(entry: z.infer<typeof run>) {
  return !terminal.has(entry.status);
}

export function requireOrcaScheduleDrained(scheduleId: string, timerId: string) {
  const timer = orcaAutomation(timerId);
  if (timer.enabled || orcaRuns(timer.id).some(unresolvedOrcaRun)) {
    throw new VerbRefusal(`Schedule ${scheduleId}: prior Orca automation ${timer.id} has enabled or unresolved work`);
  }
}
