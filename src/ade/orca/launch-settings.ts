import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';

const timeoutMs = 3000;
const byteLimit = 65536;
const nonOwnerPermissions = 0o077;
const nonOwnerWrite = 0o022;
const metadata = z.object({
  runtimeId: z.string().min(1),
  authToken: z.string().min(1),
  transports: z.array(z.object({ kind: z.string(), endpoint: z.string() })),
});

const argumentsByAgent = z.record(z.string(), z.string());
const launch = z.object({
  disabledTuiAgents: z.array(z.string()),
  agentCmdOverrides: argumentsByAgent,
  agentDefaultArgs: argumentsByAgent,
  environmentNames: z.record(z.string(), z.array(z.string())),
  agentChoices: z.object({ userArgs: argumentsByAgent }).optional(),
  agentPermission: z.object({ userArgs: argumentsByAgent }).optional(),
});

const reply = z.object({
  id: z.string(), ok: z.literal(true), _meta: z.object({ runtimeId: z.string() }), result: z.object({ settings: launch }),
});

function metadataPath() {
  const base = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'orca')
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'orca');
  return join(process.env.ORCA_USER_DATA_PATH || base, 'orca-runtime.json');
}

async function readMetadata(uid: number) {
  const file = await open(metadataPath(), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== uid || (stat.mode & nonOwnerPermissions) || stat.size > byteLimit) return;
    const bytes = Buffer.alloc(byteLimit + 1);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead > byteLimit) return;
    return metadata.parse(JSON.parse(bytes.subarray(0, bytesRead).toString('utf8')));
  } finally {
    await file.close();
  }
}

async function ownedSocket(endpoint: string, uid: number) {
  if (!isAbsolute(endpoint) || await realpath(endpoint) !== endpoint) return false;
  const parent = await lstat(dirname(endpoint));
  const socket = await lstat(endpoint);
  return parent.isDirectory() && parent.uid === uid && !(parent.mode & nonOwnerWrite)
    && socket.isSocket() && socket.uid === uid;
}

function readReply(endpoint: string, authToken: string, runtimeId: string) {
  return new Promise<z.infer<typeof launch> | undefined>(resolve => {
    const id = randomUUID();
    const socket = createConnection(endpoint);
    const clock = setTimeout(finish, timeoutMs);
    let buffer = '';
    function finish(result?: z.infer<typeof launch>) {
      clearTimeout(clock);
      socket.destroy();
      resolve(result);
    }
    socket.setEncoding('utf8');
    socket.once('error', () => finish());
    socket.once('close', () => finish());
    socket.once('connect', () => socket.write(JSON.stringify({
      id, authToken, method: 'settings.getAgentLaunch', params: {},
    }) + '\n'));
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > byteLimit) return finish();
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      try {
        const value = reply.parse(JSON.parse(buffer.slice(0, end)));
        finish(value.id === id && value._meta.runtimeId === runtimeId ? value.result.settings : undefined);
      } catch { finish(); }
    });
  });
}

/** Read only redacted launch settings from the runtime already verified by the local CLI. */
export async function readOrcaLaunchSettings(runtimeId: string | undefined) {
  const uid = process.getuid?.();
  if (!runtimeId || uid === undefined) return;
  try {
    const native = await readMetadata(uid);
    if (native?.runtimeId !== runtimeId) return;
    const unix = native.transports.filter(transport => transport.kind === 'unix');
    if (unix.length !== 1 || !await ownedSocket(unix[0].endpoint, uid)) return;
    return await readReply(unix[0].endpoint, native.authToken, runtimeId);
  } catch { return undefined; }
}
