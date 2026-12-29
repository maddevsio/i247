import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import * as processes from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as https from 'node:https';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { afterEach, beforeEach, vi, type MockInstance } from 'vitest';
import * as ownerQuotaFixture from './quota-fixture.js';
export const nativeState = {} as { directory: string; credentialPath: string; accessToken: string; child: EventEmitter & { stdout: PassThrough; stdin: Writable; kill: ReturnType<typeof vi.fn> }; sent: Record<string, unknown>[]; reply: (message: Record<string, unknown>) => unknown; httpReply: { status: number | undefined; headers?: Record<string, string>; body: string; error?: boolean; never?: boolean; beforeResponse?: () => void }; request: EventEmitter & { destroy: ReturnType<typeof vi.fn> }; get: MockInstance<typeof https.get> };


vi.mock('node:child_process', { spy: true });

vi.mock('node:https', { spy: true });

export const now = Date.parse('2026-11-11T12:00:00Z');

export const reset = '2026-11-11T14:00:00Z';

export const window = { usedPercent: 25, windowDurationMins: 300, resetsAt: Date.parse(reset) / 1000 };

export const limits = { rateLimits: { primary: window, secondary: null, credits: { hasCredits: true, unlimited: false } }, ordinaryUsageAllowed: true };


export function message(value: unknown) { nativeState.child.stdout.write(JSON.stringify(value) + '\n'); }

export function credential(token: string = nativeState.accessToken, expiresAt: number | undefined = now + 60000) {
  writeFileSync(nativeState.credentialPath, JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt }, private: 'PRIVATE_SECRET' }));
}

export function useHomeCredentials(configured: string) {
  vi.stubEnv('CLAUDE_CONFIG_DIR', configured); vi.stubEnv('HOME', nativeState.directory);
  mkdirSync(join(nativeState.directory, '.claude'));
  nativeState.credentialPath = join(nativeState.directory, '.claude', '.credentials.json');
}

export function codexReply(value: Record<string, unknown>) {
  if (value.method === 'initialize') message({ id: 0, result: {} });
  if (value.method === 'account/read') message({ id: value.id, result: { account: { type: 'chatgpt', email: 'PRIVATE' } } });
  if (value.method === 'account/rateLimits/read') message({ id: 2, result: limits });
}


beforeEach(() => {
  nativeState.directory = ownerQuotaFixture.quotaSandbox(now);
  vi.stubEnv('CLAUDE_CONFIG_DIR', nativeState.directory);
  vi.stubEnv('XDG_DATA_HOME', join(nativeState.directory, 'data'));
  vi.stubEnv('OPENCODE_DB', join(nativeState.directory, 'missing.db'));
  vi.stubEnv('KIMI_API_KEY', '');
  nativeState.credentialPath = join(nativeState.directory, '.credentials.json');
  nativeState.accessToken = randomUUID();
  credential();
  nativeState.sent = [];
  nativeState.reply = codexReply;
  nativeState.child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new Writable({ write(chunk, _encoding, callback) {
    const value = rpcRequestSchema.parse(JSON.parse(String(chunk))); nativeState.sent.push(value); queueMicrotask(() => nativeState.reply(value)); callback();
  } }), kill: vi.fn() });
  vi.spyOn(processes, 'spawn').mockReturnValue(nativeState.child as unknown as ReturnType<typeof processes.spawn>);
  const http = ownerQuotaFixture.mockQuotaHttp(JSON.stringify({ five_hour: { utilization: 5, resets_at: reset }, seven_day: { utilization: 20, resets_at: reset } }));
  nativeState.httpReply = http.reply; nativeState.request = http.request; nativeState.get = http.get;
});

afterEach(() => { ownerQuotaFixture.resetQuotaSandbox(nativeState.directory); });

const rpcRequestSchema = z.record(z.string(), z.unknown());
