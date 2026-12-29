import { randomUUID, generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withSelectedGithubIdentity } from '../../src/github/app-identity.js';
import { appLogin, githubEnvironment, withGithubApp } from '../../src/github/accounting.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const bot = { appId: 'env:APP_ID', installationId: 'env:INSTALLATION_ID', privateKeyRef: 'env:APP_KEY' };
const project = (repository = 'acme/warehouse') => ({ githubIdentity: { bot }, githubReadiness: { repository } });
const clock = new Date('2026-12-15T10:00:00Z');
const expires = '2026-12-15T11:00:00Z';
const fetchBoundary = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchBoundary.mockReset());
  vi.spyOn(Date, 'now').mockReturnValue(clock.valueOf());
  vi.stubEnv('I247_ENV_FILE', undefined);
  vi.stubEnv('I247_GITHUB_IDENTITY', 'bot');
  vi.stubEnv('APP_ID', '123');
  vi.stubEnv('INSTALLATION_ID', '456');
  vi.stubEnv('APP_KEY', pem);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function replies(repository: string, installation = { id: 456, app_id: 123, app_slug: 'fixture' }, token: { token: string; expires_at: string } = { token: randomUUID(), expires_at: expires }) {
  fetchBoundary.mockResolvedValueOnce(Response.json(installation)).mockResolvedValueOnce(Response.json(token))
    .mockResolvedValueOnce(Response.json({ total_count: 1, repositories: [{ id: 789, full_name: repository }] }));
  return token.token;
}

it('keeps ordinary gh authentication when selection is absent', async () => {
  vi.stubEnv('I247_GITHUB_IDENTITY', undefined);
  vi.stubEnv('APP_KEY', undefined);
  const environment = { GH_TOKEN: randomUUID() };
  const active = () => githubEnvironment(environment);
  expect(await withSelectedGithubIdentity(project(), active)).toBe(environment);
  expect(await withSelectedGithubIdentity(undefined, active)).toBe(environment);
  expect(fetchBoundary).not.toHaveBeenCalled();
});

it('signs installation requests and scopes each invocation to its selected repository', async () => {
  const personal = { GH_TOKEN: randomUUID(), GH_DEBUG: 'api' };
  for (const [repository, id] of [['acme/warehouse', '456'], ['another/project', '654']]) {
    vi.stubEnv('INSTALLATION_ID', id);
    const installationToken = replies(repository, { id: Number(id), app_id: 123, app_slug: 'fixture' });
    await withSelectedGithubIdentity(project(repository), () => {
      expect(appLogin()).toBe('fixture[bot]');
      expect(githubEnvironment(personal)).toEqual({ GH_HOST: 'github.com', GH_TOKEN: installationToken });
      expect(githubEnvironment(undefined)?.GH_TOKEN).toBe(installationToken);
      expect(githubEnvironment(undefined)?.APP_KEY).toBeUndefined();
      expect(withGithubApp(null, () => githubEnvironment(personal))).toBe(personal);
    });
    const [[installation, first], [token, second], [list, third]] = fetchBoundary.mock.calls.splice(0);
    expect(installation).toBe(`https://api.github.com/repos/${repository}/installation`);
    expect(token).toBe(`https://api.github.com/app/installations/${id}/access_tokens`);
    expect(second?.body).toBe(JSON.stringify({ repositories: [repository.split('/')[1]] }));
    expect(list).toBe('https://api.github.com/installation/repositories');
    expect(new Headers(third?.headers).get('authorization')).toBe(`Bearer ${installationToken}`);
    const assertion = new Headers(first?.headers).get('authorization')!.slice('Bearer '.length);
    const [header, payload, signature] = assertion.split('.');
    expect(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString()) as unknown).toMatchObject({ iss: 123 });
    expect(appLogin()).toBeUndefined();
  }
});

it('uses only an explicitly selected private dotenv file and accepts literal IDs', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'i247-app-'));
  const path = join(directory, '.env');
  try {
    vi.stubEnv('I247_GITHUB_IDENTITY', undefined);
    vi.stubEnv('APP_KEY', undefined);
    vi.stubEnv('I247_ENV_FILE', path);
    writeFileSync(path, `I247_GITHUB_IDENTITY=bot\nAPP_KEY="${pem}"\n`, { mode: 0o600 });
    replies('acme/warehouse');
    const config = { ...project(), githubIdentity: { bot: { ...bot, appId: 123, installationId: 456 } } };
    expect(await withSelectedGithubIdentity(config, appLogin)).toBe('fixture[bot]');
    vi.stubEnv('I247_ENV_FILE', directory);
    expect(() => withSelectedGithubIdentity(config, appLogin)).toThrow('private regular file');
  } finally { rmSync(directory, { recursive: true }); }
});

it.each([
  ['missing id', () => vi.stubEnv('APP_ID', undefined)],
  ['invalid id', () => vi.stubEnv('INSTALLATION_ID', '1.5')],
  ['invalid key', () => vi.stubEnv('APP_KEY', 'invalid fixture')],
  ['non-RSA key', () => vi.stubEnv('APP_KEY', generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())],
  ['wrong installation', () => replies('acme/warehouse', { id: 3, app_id: 123, app_slug: 'fixture' })],
  ['wrong app', () => replies('acme/warehouse', { id: 456, app_id: 3, app_slug: 'fixture' })],
  ['expired token', () => replies('acme/warehouse', undefined, { token: randomUUID(), expires_at: clock.toISOString() })],
  ['wrong repository', () => replies('acme/other')],
  ['access unavailable', () => fetchBoundary.mockResolvedValueOnce(new Response(null, { status: 404 }))],
])('fails closed before invoking the operation on %s', async (_, setup) => {
  setup();
  const operation = vi.fn();
  await expect(withSelectedGithubIdentity(project(), operation)).rejects.toThrow('credentials or repository access could not be verified');
  expect(operation).not.toHaveBeenCalled();
});

it('refuses unsupported selection or missing configuration', () => {
  expect(() => withSelectedGithubIdentity({}, appLogin)).toThrow('github.identity.bot and github.readiness');
  vi.stubEnv('I247_GITHUB_IDENTITY', 'fixture-unknown');
  expect(() => withSelectedGithubIdentity(project(), appLogin)).toThrow('must be bot or unset');
});
