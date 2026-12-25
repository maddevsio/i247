import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import { orcaExecutable } from './executable.js';

const inventoryTimeoutMs = 3000;
const modelCatalogTimeoutMs = 15000;
const inventory = z.object({ ok: z.literal(true), result: z.object({
  agents: z.array(z.object({ id: z.string().min(1) })),
  truncated: z.boolean().optional(),
}) });
const unsupported = z.object({ ok: z.literal(false), error: z.object({
  code: z.literal('capability_unsupported'), message: z.string(),
}) });

const catalog = z.object({ ok: z.literal(true), result: z.object({
  agent: z.string(), origin: z.string(), models: z.array(z.object({ id: z.string().min(1) })).min(1),
  listingInProgress: z.literal(false).optional(), waitExpired: z.literal(false).optional(),
}) });

export function observeOrcaModelCatalog(provider: string) {
  const command = orcaExecutable(process.env);
  if (!command) return;
  const response = read(command, ['agent', 'models', '--agent', provider], modelCatalogTimeoutMs);
  if (response?.status !== 0) return;
  const parsed = catalog.safeParse(response.body);
  if (parsed.success && parsed.data.result.agent === provider && parsed.data.result.origin !== 'unknown') {
    return { models: parsed.data.result.models.map(model => model.id), complete: true };
  }
}

function read(command: string, args: string[], timeout: number) {
  const result = spawnSync(command, [...args, '--environment', 'local', '--json'], {
    encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status === null) return;
  try { return { status: result.status, body: JSON.parse(result.stdout) as unknown }; }
  catch { return undefined; }
}

export function observeOrcaAgentInventory() {
  const command = orcaExecutable(process.env);
  if (!command) return;
  const response = read(command, ['agent', 'installed'], inventoryTimeoutMs);
  if (response?.status !== 0) return;
  const parsed = inventory.safeParse(response.body);
  if (!parsed.success) return;
  return {
    agents: new Set(parsed.data.result.agents.map(({ id }) => id)),
    complete: !parsed.data.result.truncated,
    modelSelectionUnsupported(provider: string) {
      const response = read(command, ['agent', 'models', '--agent', provider], modelCatalogTimeoutMs);
      const parsed = unsupported.safeParse(response?.body);
      return parsed.success && parsed.data.error.message === `Agent ${provider} does not support --model at launch.`;
    },
  };
}
