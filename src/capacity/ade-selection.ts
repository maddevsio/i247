import { z } from 'zod';
import { observeLocalOrca, resolveCaller } from '../ade/caller.js';
import { probe } from '../onboarding/process.js';
import { readT3ProviderUsage } from '../ade/t3/provider-usage.js';
import { readOrcaProviderUsage } from '../ade/orca/provider-usage.js';
import type { FactoryConfig } from '../config/config.js';
import type { CapacityOptions } from './source-selection.js';

const terminalTimeoutMs = 3000;
const terminalResponse = z.object({ ok: z.literal(true), result: z.object({ terminal: z.object({
  handle: z.string(), executionHostId: z.string().min(1), connected: z.literal(true), orphaned: z.literal(false).optional(),
}) }) });

type OrcaRuntime = ReturnType<typeof observeLocalOrca>;
type OrcaContext = { runtimeId?: string; host?: string; session?: string };
type T3Context = { session?: string };

async function orcaRead(context: OrcaContext) {
  const usage = await readOrcaProviderUsage(context.runtimeId).catch(() => undefined);
  return { ade: 'orca' as const, context, usage };
}

async function t3Read(config: FactoryConfig, context: T3Context) {
  let authenticated = false;
  const usage = await readT3ProviderUsage(context.session, config.t3?.environmentId, undefined, () => {
    authenticated = true;
  }).catch(() => undefined);
  return { ade: 't3' as const, context, usage, authenticated };
}

function terminalContext(runtime: OrcaRuntime, handle: string): OrcaContext | undefined {
  if (!runtime.command) return;
  const json = probe(runtime.command, ['terminal', 'show', '--terminal', handle, '--environment', 'local', '--json'], process.cwd(), terminalTimeoutMs);
  if (!json) return;
  try {
    const { terminal } = terminalResponse.parse(JSON.parse(json)).result;
    if (terminal.handle === handle && terminal.executionHostId === 'local') {
      return { runtimeId: runtime.runtimeId, host: terminal.executionHostId };
    }
  } catch { /* An unconfirmed terminal does not identify the ADE. */ }
}

async function callerReading(config: FactoryConfig) {
  const handle = process.env.ORCA_TERMINAL_HANDLE?.trim();
  const t3Terminal = process.env.TERM_PROGRAM === 't3code';
  const session = t3Terminal ? undefined : process.env.T3CODE_THREAD_ID?.trim();
  if (session || t3Terminal) {
    if (handle || process.env.ORCA_AGENT_SESSION_ID?.trim()) return;
    const reading = await t3Read(config, { session });
    return reading.authenticated ? reading : undefined;
  }
  if (handle) {
    const runtime = observeLocalOrca();
    const context = terminalContext(runtime, handle);
    return context && orcaRead(context);
  }
  const caller = resolveCaller();
  if (caller.backend !== 'orca') return;
  return orcaRead({ session: caller.sessionId, runtimeId: caller.runtimeId });
}

export async function selectAde(config: FactoryConfig, options: CapacityOptions) {
  if (options.ade === 't3') return { reading: await t3Read(config, {}) };
  if (options.ade === 'orca') return { reading: await availableOrca(observeLocalOrca()) };
  const caller = await callerReading(config);
  if (caller) return { reading: caller };
  const t3 = await t3Read(config, {});
  if (t3.authenticated && config.t3?.environmentId) return { reading: t3 };
  const other = await availableOrca(observeLocalOrca());
  if (other?.usage && t3.usage) return { ambiguous: true };
  if (t3.usage) return { reading: t3 };
  return { reading: other?.usage ? other : undefined };
}

function availableOrca(runtime: OrcaRuntime) {
  if (runtime.command) return orcaRead({ runtimeId: runtime.runtimeId });
}
