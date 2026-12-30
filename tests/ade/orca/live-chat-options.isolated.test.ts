import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { liveChatOptions } from '../../../src/ade/orca/live-chat-options.js';
import { probe } from '../../../src/onboarding/process.js';

vi.mock('../../../src/onboarding/process.js', () => ({ probe: vi.fn() }));

const cli = '/Orca/Contents/Resources/bin/orca';
const runtimeId = 'verified-runtime';
const session = 'native-session';
const status = JSON.stringify({ ok: true, result: {
  app: { running: true, pid: 42 }, runtime: { reachable: true, runtimeId },
} });
const options = { current: { model: 'kimi-code/k3', effort: 'low', confirmed: ['model'] } };

it.each([undefined, 'malformed JSON', '{"ok":true,"result":{}}'])('does not read options without a verified runtime (%s)', observed => {
  vi.mocked(probe).mockReset().mockReturnValueOnce(observed);
  expect(liveChatOptions(cli, session)).toBeUndefined();
  expect(probe).toHaveBeenCalledExactlyOnceWith(cli, ['status', '--environment', 'local', '--json']);
});

it.each(['linux', 'darwin'] as const)('executes the generated local read for %s with the runtime fence', async platform => {
  vi.mocked(probe).mockReset().mockReturnValueOnce(status).mockReturnValueOnce(JSON.stringify(options));
  expect(liveChatOptions(cli, session)).toEqual(options);
  const [, [mode, script, ...args]] = vi.mocked(probe).mock.calls[1];
  expect([mode, ...args]).toEqual(['-e', '42', cli, runtimeId, session]);
  const response = { ok: true, _meta: { runtimeId }, result: options };
  let target = runtimeId;
  const call = vi.fn(async (_method: string, params: object, request: {
    requestSelection: { paramsForStatus: (status: object) => object };
  }) => {
    expect(request.requestSelection.paramsForStatus({ runtimeId: target })).toBe(params);
    return response;
  });
  const log = vi.fn();
  const proc = { argv: ['node', ...args], platform, exitCode: 0 };
  const require = (module: string) => {
    if (module === 'node:fs') return { realpathSync: (path: string) => path === '/proc/42/exe' ? '/Orca/orca' : path };
    if (module === 'node:path') return posix;
    expect(module).toBe(platform === 'linux'
      ? '/Orca/resources/app.asar.unpacked/out/cli/runtime/client.js'
      : '/Orca/Contents/Resources/app.asar.unpacked/out/cli/runtime/client.js');
    return { RuntimeClient: class { call = call; } };
  };
  const run = () => runInNewContext(script, { process: proc, console: { log }, require }) as Promise<void>;
  await run();
  expect(call.mock.calls[0].slice(0, 2)).toEqual(['agentSession.options', { sessionId: session }]);
  expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify(options));
  log.mockClear();
  response._meta.runtimeId = 'wrong-response-runtime';
  await run();
  expect(log).not.toHaveBeenCalled();
  target = 'restarted-runtime';
  await run();
  expect(proc.exitCode).toBe(1);
  expect(log).not.toHaveBeenCalled();
});
