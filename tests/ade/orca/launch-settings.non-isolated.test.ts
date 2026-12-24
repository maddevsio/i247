import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { readOrcaLaunchSettings } from '../../../src/ade/orca/launch-settings.js';

const request = z.object({ id: z.string(), method: z.string(), authToken: z.string(), params: z.object({}) });
const settings = { disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {} };

it('accepts the authenticated local settings response only for the verified runtime and private metadata', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'i247-orca-'));
  const endpoint = join(directory, 'rpc.sock');
  const metadata = join(directory, 'orca-runtime.json');
  const authToken = 'synthetic-runtime-auth';
  const runtimeId = 'fixture-runtime';
  const seen: z.infer<typeof request>[] = [];
  let replyRuntime = runtimeId;
  const server = createServer(socket => {
    socket.setEncoding('utf8');
    socket.once('data', (chunk: string) => {
      const row = request.parse(JSON.parse(chunk));
      seen.push(row);
      socket.end(JSON.stringify({ id: row.id, ok: true, _meta: { runtimeId: replyRuntime }, result: { settings } }) + '\n');
    });
  });
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(endpoint, resolve));
    vi.stubEnv('ORCA_USER_DATA_PATH', directory);
    await writeFile(metadata, JSON.stringify({ runtimeId, authToken, transports: [{ kind: 'unix', endpoint }] }), { mode: 0o600 });
    expect(await readOrcaLaunchSettings(runtimeId)).toEqual(settings);
    expect(seen).toEqual([{ id: expect.any(String) as unknown, method: 'settings.getAgentLaunch', params: {}, authToken }]);

    replyRuntime = 'different-runtime';
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
    expect(await readOrcaLaunchSettings('other-cli-runtime')).toBeUndefined();
    await chmod(metadata, 0o644);
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
    expect(seen).toHaveLength(2);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
