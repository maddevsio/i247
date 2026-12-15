import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.ts';
import { githubAppRequest } from './native.ts';
import { withGithubApp } from './accounting.ts';
import { millisecondsPerSecond, secondsPerMinute } from '../model/time-units.ts';

const groupAndOtherPermissions = 0o077;
const envPrefix = 'env:';
const jwtLifetimeSeconds = 540;
type Bot = { appId: number | string; installationId: number | string; privateKeyRef: string };
type ProjectIdentity = { githubIdentity?: { bot: Bot }; githubReadiness?: { repository: string } };

const installationSchema = z.object({
  id: z.int().positive(),
  app_id: z.int().positive(),
  app_slug: z.string().regex(/^[a-z0-9-]+$/i),
});
const repositorySchema = z.object({ id: z.int().positive(), full_name: z.string() });
const tokenSchema = z.object({ token: z.string().min(1), expires_at: z.iso.datetime() });
const listSchema = z.object({ total_count: z.literal(1), repositories: z.tuple([repositorySchema]) });

function identityEnvironment() {
  const file = process.env.I247_ENV_FILE;
  if (!file) return process.env;
  try {
    const metadata = statSync(file);
    if (!metadata.isFile() || (metadata.mode & groupAndOtherPermissions) !== 0) throw new Error();
    return { ...parseEnv(readFileSync(file, 'utf8')), ...process.env };
  } catch {
    throw new VerbRefusal('Cannot load GitHub identity dotenv file; select a private regular file with mode 0600');
  }
}

function resolveId(reference: number | string, env: NodeJS.ProcessEnv) {
  const id = typeof reference === 'number' ? reference : Number(env[reference.slice(envPrefix.length)]);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error();
  return id;
}

function appJwt(id: number, privateKey: string, now: number) {
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'rsa') throw new Error();
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: id, iat: now - secondsPerMinute, exp: now + jwtLifetimeSeconds })}`;
  return `${claims}.${sign('RSA-SHA256', Buffer.from(claims), key).toString('base64url')}`;
}

async function installationIdentity(bot: Bot, repository: string, env: NodeJS.ProcessEnv) {
  try {
    const appId = resolveId(bot.appId, env);
    const installationId = resolveId(bot.installationId, env);
    const privateKeyVariable = bot.privateKeyRef.slice(envPrefix.length);
    const jwt = appJwt(appId, env[privateKeyVariable]!, Math.floor(Date.now() / millisecondsPerSecond));
    const installation = installationSchema.parse(await githubAppRequest(`repos/${repository}/installation`, jwt));
    if (installation.id !== installationId || installation.app_id !== appId) throw new Error();
    const scoped = tokenSchema.parse(await githubAppRequest(`app/installations/${installationId}/access_tokens`, jwt, { repositories: [repository.split('/')[1]] }));
    if (Date.parse(scoped.expires_at) <= Date.now()) throw new Error();
    const access = listSchema.parse(await githubAppRequest('installation/repositories', scoped.token));
    if (access.repositories[0].full_name.toLowerCase() !== repository.toLowerCase()) throw new Error();
    return { token: scoped.token, privateKeyVariable, login: `${installation.app_slug}[bot]` };
  } catch {
    throw new VerbRefusal('GitHub App credentials or repository access could not be verified');
  }
}

export function withSelectedGithubIdentity<T>(project: ProjectIdentity | undefined, operation: () => T | Promise<T>): T | Promise<T> {
  if (!project) return operation();
  const env = identityEnvironment();
  if (!env.I247_GITHUB_IDENTITY) return operation();
  if (env.I247_GITHUB_IDENTITY !== 'bot') throw new VerbRefusal('I247_GITHUB_IDENTITY must be bot or unset');
  const bot = project.githubIdentity?.bot;
  const repository = project.githubReadiness?.repository;
  if (!bot || !repository) throw new VerbRefusal('Bot identity requires github.identity.bot and github.readiness');
  return installationIdentity(bot, repository, env).then<T>(app => withGithubApp(app, operation));
}
