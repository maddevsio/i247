import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolveCaller } from '../../src/ade/caller.js';
import { contactHint } from '../../src/ade/guidance.js';
import { probe } from '../../src/onboarding/process.js';

vi.mock('../../src/onboarding/process.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/onboarding/process.js')>(), probe: vi.fn(),
}));
const read = vi.mocked(probe);
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'i247-caller-'));
  read.mockReset();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function executable(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '#!/bin/sh\nexit 0\n');
  chmodSync(file, 0o755);
  return file;
}

const runtime = { state: 'ready', reachable: true };
const nativeChat = { orcaSessionId: 'orca_session_id:chat', live: true };
const status = (caller: unknown = nativeChat, readiness = runtime) =>
  JSON.stringify({ ok: true, result: { runtime: readiness, caller } });

it('ignores empty markers and a tool path alone', () => {
  expect(resolveCaller({ T3CODE_THREAD_ID: ' ', ORCA_AGENT_SESSION_ID: ' ',
    ORCA_CLI_COMMAND: executable(join(root, 'cli')) })).toEqual({ backend: null, sessionId: null });
  expect(read).not.toHaveBeenCalled();
});

it.each([
  [{ T3CODE_THREAD_ID: 't', ORCA_AGENT_SESSION_ID: 'o' }, 'Conflicting'],
  [{ T3CODE_THREAD_ID: 't', ORCA_TERMINAL_HANDLE: 'x' }, 'Conflicting'],
  [{ ORCA_TERMINAL_HANDLE: 'x' }, 'terminal'],
  [{ ORCA_TERMINAL_HANDLE: 'x', ORCA_AGENT_SESSION_ID: 'o' }, 'terminal'],
])('keeps ambiguous and absent markers neutral (%j)', (env, reason) => {
  expect(resolveCaller(env)).toMatchObject({ backend: null, sessionId: null, reason: asymmetric.stringContaining(reason) });
  expect(read).not.toHaveBeenCalled();
});

it.each([
  [undefined, null],
  ['garbage', null],
  [JSON.stringify({ thread: { threadId: 'other', archived: false } }), null],
  [JSON.stringify({ thread: { threadId: 'thread', archived: true } }), null],
  [JSON.stringify({ thread: { threadId: 'thread', archived: false, deletedAt: 'deleted' } }), null],
  [JSON.stringify({ thread: { threadId: 'thread', archived: false } }), 't3'],
])('verifies the T3 marker with a bounded thread read (%s)', (response, backend) => {
  read.mockReturnValue(response);
  expect(resolveCaller({ T3CODE_THREAD_ID: ' thread ' }).backend).toBe(backend);
  expect(read).toHaveBeenCalledWith(expect.any(String), ['thread', 'show', 'thread', '--json', '--messages', '0'], process.cwd(), 3000);
});

it.each([
  undefined, 'malformed', status(null), status({ ...nativeChat, live: false }),
  status({ ...nativeChat, orcaSessionId: 'other' }), status(nativeChat, { state: 'not_running', reachable: false }),
  status(nativeChat, { state: 'ready', reachable: false }),
])('refuses an unverified Orca runtime or caller (%s)', response => {
  read.mockReturnValue(response);
  expect(resolveCaller({ ORCA_AGENT_SESSION_ID: 'chat', ORCA_CLI_COMMAND: executable(join(root, 'cli')) })).toMatchObject({ backend: null, sessionId: null });
  expect(read).toHaveBeenCalledTimes(1);
});

it.skipIf(process.platform !== 'linux')('uses the explicit executable, PATH, then the shim and skips the screen reader', () => {
  const shim = executable(join(root, 'orca', 'linux-orca-cli-shim', 'orca-ide'));
  const onPath = executable(join(root, 'bin', 'orca-ide'));
  const explicit = executable(join(root, 'cli with spaces'));
  executable(join(root, 'bin', 'orca'));
  const env = { ORCA_AGENT_SESSION_ID: 'orca_session_id:chat', PATH: dirname(onPath), XDG_CONFIG_HOME: root };
  read.mockReturnValue(status());
  expect(resolveCaller({ ...env, ORCA_CLI_COMMAND: explicit })).toEqual({ backend: 'orca', sessionId: 'chat', send: false });
  expect(read.mock.calls[0]?.[0]).toBe(explicit);
  read.mockClear();
  resolveCaller({ ...env, ORCA_CLI_COMMAND: 'orca' });
  expect(read.mock.calls[0]?.[0]).toBe(onPath);
  rmSync(onPath);
  read.mockReset().mockReturnValue(undefined);
  expect(resolveCaller({ ...env, ORCA_CLI_COMMAND: 'orca' })).toMatchObject({ backend: null, reason: asymmetric.stringContaining('shim') });
  expect(read.mock.calls[0]?.[0]).toBe(shim);
  rmSync(shim);
  expect(resolveCaller(env)).toMatchObject({ backend: null, reason: asymmetric.stringContaining('CLI is unavailable') });
});

it('accepts a named override on PATH and skips the Linux shim on macOS', () => {
  const override = executable(join(root, 'bin', 'custom-orca'));
  const env = { ORCA_AGENT_SESSION_ID: 'chat', PATH: dirname(override), XDG_CONFIG_HOME: root };
  read.mockReturnValue(status());
  resolveCaller({ ...env, ORCA_CLI_COMMAND: 'custom-orca' });
  expect(read.mock.calls[0]?.[0]).toBe(override);
  executable(join(root, 'orca', 'linux-orca-cli-shim', 'orca-ide'));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    expect(resolveCaller(env)).toMatchObject({ backend: null, reason: asymmetric.stringContaining('CLI is unavailable') });
  } finally { Object.defineProperty(process, 'platform', platform); }
});

it('shows verified command forms for registered compatible recipients', () => {
  const command = executable(join(root, "custom 'orca-ide'"));
  read.mockReturnValueOnce(status()).mockReturnValueOnce('Usage: orca-ide agent send <id> <text>\n--environment');
  const env = { PATH: '', ORCA_AGENT_SESSION_ID: 'chat', ORCA_CLI_COMMAND: command };
  const caller = resolveCaller(env);
  const named = { ...runtime, runtimeId: 'controlled-orca' };
  read.mockReturnValueOnce(status(nativeChat, named)).mockReturnValueOnce('Usage: orca-ide agent send <id> <text>');
  expect(resolveCaller(env)).toEqual({ backend: 'orca', sessionId: 'chat', runtimeId: 'controlled-orca', send: false });
  const t3 = { backend: 't3', sessionId: 't3-id' } as const;
  const orca = { backend: 'orca', sessionId: 'orca-id', surface: 'chat' } as const;
  expect(contactHint(caller, 'coordinator')).toBe('Confirm the registered recipient for coordinator before sending.');
  expect(contactHint(caller, 'coordinator', orca)).toContain(
    String.raw`'${root}/custom '\''orca-ide'\''' agent send 'orca_session_id:orca-id' '<message>' --environment local`,
  );
  expect(contactHint(caller, 'worker', { ...orca, surface: 'terminal' })).toContain('Reconcile the active Orca dispatch');
  expect(contactHint(caller, 'coordinator', t3)).toContain('registered T3 session t3-id');
  expect(contactHint({ backend: 'orca', sessionId: 'chat', send: false }, 'coordinator', orca)).toContain('verify the Orca messaging capability');
  expect(contactHint({ backend: 't3', sessionId: 'caller' }, 'coordinator', t3)).toContain('t3_thread_send for t3-id');
  expect(contactHint(resolveCaller({}), 'coordinator', t3)).toBe('Contact the assigned coordinator using its registered session.');
  expect(read).toHaveBeenNthCalledWith(2, command, ['agent', 'send', '--environment', 'local', '--help'], process.cwd(), 3000);
});
