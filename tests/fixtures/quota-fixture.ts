import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as https from 'node:https';
import { EventEmitter } from 'node:events';
import { vi } from 'vitest';

export function mockQuotaHttp(body: string) {
  const reply: { status: number | undefined; headers?: Record<string, string>; body: string; error?: boolean; never?: boolean; beforeResponse?: () => void } = { status: 200, body };
  const request = Object.assign(new EventEmitter(), { destroy: vi.fn((error: Error) => { request.emit('error', error); request.emit('close'); }) });
  const get = vi.spyOn(https, 'get').mockImplementation((...args: unknown[]) => {
    const callback = args[2] as (response: unknown) => void;
    queueMicrotask(() => {
      reply.beforeResponse?.();
      const response = Object.assign(new EventEmitter(), { statusCode: reply.status, headers: reply.headers });
      callback(response);
      if (reply.never) return;
      if (reply.error) response.emit('error', new Error('PRIVATE'));
      else { response.emit('data', Buffer.from(reply.body)); response.emit('end'); }
      request.emit('close');
    });
    return request as unknown as ReturnType<typeof https.get>;
  });
  return { reply, request, get };
}

export function quotaSandbox(now: number): string {
  const directory = mkdtempSync(join(tmpdir(), 'quota-test-'));
  vi.stubEnv('HOME', directory);
  vi.stubEnv('XDG_CACHE_HOME', join(directory, 'cache'));
  vi.useFakeTimers(); vi.setSystemTime(now);
  return directory;
}
export function resetQuotaSandbox(directory: string): void {
  vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
}
