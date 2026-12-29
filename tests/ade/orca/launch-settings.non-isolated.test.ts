import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import * as net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { readOrcaLaunchSettings } from '../../../src/ade/orca/launch-settings.js';

const request = z.object({ id: z.string(), method: z.string(), authToken: z.string(), params: z.object({}) });
const settings = { disabledTuiAgents: [], agentCmdOverrides: {}, agentDefaultArgs: {}, environmentNames: {} };

function settingsFixture() {
  return mkdtemp(join(tmpdir(), 'i247-orca-')).then(directory => ({
    directory, metadata: join(directory, 'orca-runtime.json'), runtimeId: 'fixture-runtime',
  }));
}

it('accepts the authenticated local settings response only for the verified runtime and private metadata', async () => {
  const { directory, metadata, runtimeId } = await settingsFixture();
  const endpoint = join(directory, 'rpc.sock');
  const authToken = randomUUID();
  const seen: z.infer<typeof request>[] = [];
  let replyRuntime = runtimeId;
  let responseMode: 'whole' | 'split' | 'wrong-id' | 'invalid' | 'oversize' = 'whole';
  const server = net.createServer(socket => {
    socket.setEncoding('utf8');
    socket.once('data', (chunk: string) => {
      const row = request.parse(JSON.parse(chunk));
      seen.push(row);
      const id = responseMode === 'wrong-id' ? 'wrong-id' : row.id;
      const payload = JSON.stringify({ id, ok: true, _meta: { runtimeId: replyRuntime }, result: { settings } });
      switch (responseMode) {
        case 'split':
          socket.write(payload);
          setImmediate(() => socket.end('\n'));
          break;
        case 'invalid': socket.end('invalid\n'); break;
        case 'oversize': socket.end('x'.repeat(65537)); break;
        case 'whole': case 'wrong-id': socket.end(payload + '\n');
      }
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
    replyRuntime = runtimeId;
    responseMode = 'split';
    expect(await readOrcaLaunchSettings(runtimeId)).toEqual(settings);
    for (const mode of ['wrong-id', 'invalid', 'oversize'] as const) {
      responseMode = mode;
      expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
    }
    responseMode = 'whole';
    await verifyDefaultProfiles(directory, runtimeId, endpoint, authToken);
    vi.stubEnv('ORCA_USER_DATA_PATH', directory);
    await chmod(metadata, 0o644);
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
    expect(seen).toHaveLength(9);
  } finally {
    vi.unstubAllEnvs();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});

async function verifyDefaultProfiles(directory: string, runtimeId: string, endpoint: string, authToken: string) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  vi.stubEnv('ORCA_USER_DATA_PATH', undefined);
  vi.stubEnv('HOME', directory);
  try {
    for (const [host, configHome, profile] of [
      ['linux', directory, join(directory, 'orca')],
      ['linux', undefined, join(directory, '.config', 'orca')],
      ['darwin', undefined, join(directory, 'Library', 'Application Support', 'orca')],
    ] as const) {
      Object.defineProperty(process, 'platform', { ...platform, value: host });
      vi.stubEnv('XDG_CONFIG_HOME', configHome);
      await mkdir(profile, { recursive: true });
      await writeFile(join(profile, 'orca-runtime.json'), JSON.stringify({ runtimeId, authToken,
        transports: [{ kind: 'unix', endpoint }],
      }), { mode: 0o600 });
      expect(await readOrcaLaunchSettings(runtimeId)).toEqual(settings);
    }
  } finally { Object.defineProperty(process, 'platform', platform); }
}

it('refuses non-native endpoints and oversized runtime metadata before any socket write', async () => {
  const { directory, metadata, runtimeId } = await settingsFixture();
  vi.stubEnv('ORCA_USER_DATA_PATH', directory);
  const writeMetadata = (endpoint: string) => writeFile(metadata, JSON.stringify({
    runtimeId, authToken: 'fixture', transports: [{ kind: 'unix', endpoint }],
  }), { mode: 0o600 });
  try {
    expect(await readOrcaLaunchSettings(undefined)).toBeUndefined();
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
    await writeMetadata('relative.sock');
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
    await writeMetadata(join(directory, 'missing.sock'));
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
    await writeFile(metadata, 'x'.repeat(65537));
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  }
});

it('keeps quota scope unknown when the private Orca socket stops listening', async () => {
  const { directory, metadata, runtimeId } = await settingsFixture();
  const address = join(directory, 'active.sock');
  const endpoint = join(directory, 'idle.sock');
  const server = net.createServer();
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(address, resolve));
    await rename(address, endpoint);
    await new Promise<void>(resolve => server.close(() => resolve()));
    vi.stubEnv('ORCA_USER_DATA_PATH', directory);
    await writeFile(metadata, JSON.stringify({
      runtimeId, authToken: 'fixture', transports: [{ kind: 'unix', endpoint }],
    }), { mode: 0o600 });
    expect(await readOrcaLaunchSettings(runtimeId)).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
