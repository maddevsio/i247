import { readFile } from 'node:fs/promises';
import { request as requestHttp, type IncomingMessage } from 'node:http';
import { request as requestHttps } from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { VerbRefusal } from '../../model/verb-refusal.js';

export const t3ReadTimeoutMs = 5000;
export const t3Protocol = 2;

const descriptorSchema = z.object({
  environmentId: z.string().min(1),
  serverVersion: z.string().min(1),
  orchestrationProtocolVersion: z.literal(t3Protocol),
});

const runtimeSchema = z.object({ version: z.literal(1), origin: z.url() });
const unauthorized = 401;
const forbidden = 403;
const notFound = 404;
const ok = 200;
const multipleChoices = 300;

export function t3Refusal(kind: 'UNAVAILABLE' | 'INCOMPATIBLE' | 'DISCONNECTED' | 'AUTH_FAILED' | 'THREAD_NOT_FOUND', reason: string) {
  return new VerbRefusal(`T3_${kind}: ${reason}`);
}

export function t3Json(text: string, source: string): unknown {
  try { return JSON.parse(text); }
  catch { throw t3Refusal('INCOMPATIBLE', `invalid JSON from ${source}`); }
}

async function receive(response: IncomingMessage) {
  const status = response.statusCode!;
  const chunks: Buffer[] = [];
  for await (const chunk of response as AsyncIterable<Buffer>) chunks.push(chunk);
  return { status, ok: status >= ok && status < multipleChoices, text: Buffer.concat(chunks).toString('utf8') };
}

function readSignal(deadline?: AbortSignal) {
  const timeout = AbortSignal.timeout(t3ReadTimeoutMs);
  return deadline ? AbortSignal.any([deadline, timeout]) : timeout;
}

function responseBody(url: URL, method: 'GET' | 'POST', token?: string, deadline?: AbortSignal) {
  const headers = { 'x-t3-orchestration-protocol': String(t3Protocol), ...token && { authorization: `Bearer ${token}` } };
  const request = url.protocol === 'https:' ? requestHttps : requestHttp;
  // Direct loopback HTTP uses no redirect, proxy, or remote credential forwarding.
  return new Promise<Awaited<ReturnType<typeof receive>>>((resolve, reject) => {
    request(url, { method, headers, agent: false, signal: readSignal(deadline) }, response => {
      void receive(response).then(resolve, reject);
    }).once('error', reject).end();
  }).catch(() => {
    throw token
      ? t3Refusal('DISCONNECTED', 'request failed or timed out')
      : t3Refusal('UNAVAILABLE', 'local server descriptor could not be reached');
  });
}

export async function t3ReadRequest(origin: URL, path: string, token: string, method: 'GET' | 'POST', deadline?: AbortSignal) {
  const response = await responseBody(new URL(path, origin), method, token, deadline);
  if (response.status === unauthorized || response.status === forbidden) throw t3Refusal('AUTH_FAILED', 'the server rejected the scoped session');
  if (response.status === notFound && method === 'GET') throw t3Refusal('THREAD_NOT_FOUND', 'the server could not find the requested thread');
  if (!response.ok) throw t3Refusal('INCOMPATIBLE', `read endpoint returned HTTP ${response.status}`);
  return t3Json(response.text, 'the T3 read endpoint');
}

async function localOrigin(home: string, deadline?: AbortSignal) {
  const path = join(home, 'userdata', 'server-runtime.json');
  const text = await readFile(path, { encoding: 'utf8', signal: readSignal(deadline) })
    .catch(() => { throw t3Refusal('UNAVAILABLE', 'local server runtime file could not be read'); });
  const runtime = runtimeSchema.safeParse(t3Json(text, 'the local runtime file'));
  if (!runtime.success) throw t3Refusal('INCOMPATIBLE', 'local server runtime file has an unsupported format');
  const url = new URL(runtime.data.origin);
  // A native session is issued for the local installation. Only trust its loopback origin.
  if (!['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || url.href !== `${url.origin}/` || !['http:', 'https:'].includes(url.protocol)) {
    throw t3Refusal('INCOMPATIBLE', 'the runtime file must describe a loopback HTTP(S) origin');
  }
  return url;
}

export async function discoverT3Reader(deadline?: AbortSignal) {
  const home = process.env.T3CODE_HOME || join(homedir(), '.t3');
  const origin = await localOrigin(home, deadline);
  const response = await responseBody(new URL('/.well-known/t3/environment', origin), 'GET', undefined, deadline);
  if (!response.ok) throw t3Refusal('INCOMPATIBLE', `server descriptor returned HTTP ${response.status}`);
  const descriptor = descriptorSchema.safeParse(t3Json(response.text, 'the T3 environment descriptor'));
  if (!descriptor.success) throw t3Refusal('INCOMPATIBLE', 'server descriptor must advertise Orchestrator V2');
  return { home, origin, descriptor: descriptor.data };
}
