import { z } from 'zod';
import { probe } from '../../onboarding/process.js';

const optionsTimeoutMs = 5000;
const runtimeStatus = z.object({ ok: z.literal(true), result: z.object({
  app: z.object({ running: z.literal(true), pid: z.int().positive() }),
  runtime: z.object({ reachable: z.literal(true), runtimeId: z.string().min(1) }),
}) });

const optionReadback = z.object({
  current: z.object({ confirmed: z.array(z.string()).optional() }).catchall(z.unknown()).optional(),
});

export function liveChatOptions(cli: string, session: string) {
  const status = parse(runtimeStatus, probe(cli, ['status', '--environment', 'local', '--json']));
  if (!status) return;
  const { app, runtime } = status.result;
  return parse(optionReadback, probe(process.execPath,
    ['-e', readOptions, String(app.pid), cli, runtime.runtimeId, session], process.cwd(), optionsTimeoutMs));
}

function parse<Schema extends z.ZodType>(schema: Schema, raw: string | undefined) {
  try { return schema.parse(JSON.parse(raw ?? '')); }
  catch { return undefined; }
}

const readOptions = String.raw`
const { realpathSync } = require('node:fs');
const { dirname, join } = require('node:path');
const [pid, cli, runtimeId, sessionId] = process.argv.slice(1);

async function read() {
  const resources = process.platform === 'linux'
    ? join(dirname(realpathSync('/proc/' + pid + '/exe')), 'resources')
    : dirname(dirname(realpathSync(cli)));
  const { RuntimeClient } = require(join(resources, 'app.asar.unpacked/out/cli/runtime/client.js'));
  const client = new RuntimeClient(undefined, 3500, null, null);
  const params = { sessionId };
  const response = await client.call('agentSession.options', params, { requestSelection: {
    paramsForStatus: status => {
      if (status.runtimeId !== runtimeId) throw new Error('Orca changed before the native read.');
      return params;
    },
  } });
  if (response.ok && response._meta?.runtimeId === runtimeId) console.log(JSON.stringify(response.result));
}

read().catch(() => { process.exitCode = 1; });
`;
