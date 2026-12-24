import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { configuration } from '../fixtures/fixture.js';
import { updatePackage } from '../../src/runtime/package-runtime.js';
import { nodeEnvironment } from '../../src/runtime/cli-command.js';

const version = '0.2.0';
const sha = 'f'.repeat(40);
let temp: ReturnType<typeof temporaryDirectory>;
let root: string;
let consumer: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  temp = temporaryDirectory('release-bootstrap-');
  root = join(temp.path, 'runtime');
  consumer = join(temp.path, 'consumer');
  mkdirSync(consumer);
  env = { ...nodeEnvironment(), I247_RUNTIME: root, HOME: temp.path, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
});

afterEach(() => temp.remove());

function command(executable: string, ...args: string[]) {
  return spawnSync(executable, args, { cwd: consumer, env, encoding: 'utf8', timeout: 15000 });
}

function run(executable: string, ...args: string[]) {
  const result = command(executable, ...args);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

function releaseFiles(source = sha, releaseVersion = version) {
  const workspace = mkdtempSync(join(temp.path, 'package-fixture-'));
  const content = join(workspace, 'package');
  mkdirSync(content);
  for (const path of ['bin', 'dist', 'scripts/build', 'i247.bootstrap.yaml']) {
    cpSync(path, join(content, path), { recursive: true, filter: file => !['code-quality', 'i247'].includes(file.split('/').at(-1)!) });
  }
  symlinkSync(resolve('node_modules'), join(content, 'node_modules'));
  writeFileSync(join(content, 'package.json'), JSON.stringify({ name: 'i247', version: releaseVersion, type: 'module' }));
  writeFileSync(join(content, 'dist/release.json'), JSON.stringify({ sha: source }));
  const assets = join(workspace, 'assets');
  mkdirSync(assets);
  const archive = join(assets, 'i247.tgz');
  run('tar', '-czf', archive, '-C', workspace, 'package');
  const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(join(assets, 'release.json'), JSON.stringify({ version: releaseVersion, sha: source, sha256, artifact: 'i247.tgz' }));
  writeFileSync(join(assets, 'i247.tgz.sha256'), `${sha256}  i247.tgz\n`);
  const installer = readFileSync('scripts/install-i247.sh', 'utf8').replace('@I247_RELEASE_PINS@', `${releaseVersion} ${source} ${sha256}`);
  writeFileSync(join(assets, 'install-i247.sh'), installer);
  return assets;
}

function releaseTransport(assets: string) {
  const bin = join(temp.path, 'transport');
  const calls = join(temp.path, 'downloads');
  mkdirSync(bin);
  writeFileSync(join(bin, 'curl'), `#!/bin/bash
set -eu
destination=
while (( $# > 1 )); do
  case "$1" in
    --output) destination="$2"; shift ;;
  esac
  shift
done
url="${'${@: -1}'}"
echo "$url" >> "$I247_FIXTURE_CALLS"
case "$url" in
  https://github.com/maddevsio/i247/releases/latest/download/install-i247.sh|https://github.com/maddevsio/i247/releases/download/v${version}/*)
    if [[ -n "$destination" ]]; then
      cp "$I247_FIXTURE_ASSETS/${'${url##*/}'}" "$destination"
    else
      cat "$I247_FIXTURE_ASSETS/${'${url##*/}'}"
    fi ;;
  *) exit 22 ;;
esac
`, { mode: 0o755 });
  env = { ...env, PATH: `${bin}:${env.PATH}`, I247_FIXTURE_ASSETS: assets, I247_FIXTURE_CALLS: calls };
  return calls;
}

function emptyInstallation(portableSchedule = false) {
  const config = configuration();
  for (const key of Object.keys(config.context)) config.context[key] = resolve(config.root, config.context[key]);
  for (const role of Object.values(config.roles)) {
    for (const entry of role.context ?? []) entry.path = resolve(config.root, entry.path);
  }
  config.root = consumer;
  config.githubReadiness!.testFixture = false;
  config.state.directory = join(consumer, '.i247');
  if (portableSchedule) config.scheduling = {
    command: ['t3'], alias: 'fixture', threads: {},
    schedules: { 'portable-tick': {
      backend: 'ade', owner: 'coordinator', audience: ['coordinator'], enabled: false,
      timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'prompt', prompt: 'Check local state.' },
      graceSeconds: 60, observationMaxAgeSeconds: 900,
    } },
  };
  const file = join(consumer, 'target.yaml');
  writeFileSync(join(consumer, '.gitignore'), '/.i247/\n');
  writeFileSync(file, JSON.stringify(config));
  const actor = ['--role', 'coordinator', '--session', 'fixture-coordinator', '--config', file];
  const initialize = ['state', 'initialize', '--value', `acknowledge-unknown:${config.id}`];
  return { actor, initialize, file };
}

function initialize(launcher: string, { actor, initialize }: ReturnType<typeof emptyInstallation>) {
  const refusal = command(launcher, ...initialize, ...actor, '--role', 'implementer');
  expect(refusal.stderr).toContain('Forbidden: config.operational');
  expect(run(launcher, ...initialize, ...actor)).toContain('State initialize: initialized');
}

function changeUpstream() {
  const commit = (...args: string[]) => run('git', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args).trim();
  const tree = run('git', 'write-tree').trim();
  const base = commit('commit-tree', tree, '-m', 'base');
  run('git', 'update-ref', 'HEAD', base);
  const advanced = commit('commit-tree', tree, '-p', base, '-m', 'advanced upstream');
  const diverged = commit('commit-tree', tree, '-m', 'independent upstream history');
  return { base, tips: [advanced, diverged] };
}

it.each([
  { selector: 'latest/download', streamed: true },
  { selector: `download/v${version}`, streamed: false },
])('bootstraps from $selector and grants an authorized writer without smoke fixtures', ({ selector, streamed }) => {
  const assets = releaseFiles();
  const calls = releaseTransport(assets);
  const installer = join(temp.path, 'installer.sh');
  const releases = 'https://github.com/maddevsio/i247/releases';
  const url = `${releases}/${selector}/install-i247.sh`;
  const launcher = join(root, 'bin/i247');
  const installation = emptyInstallation();
  const { actor, initialize: args, file } = installation;
  run('git', 'init', '-q');
  if (streamed) {
    const source = resolve(assets, '../package/bin/i247.mjs');
    const refusal = command(source, ...args, ...actor);
    expect(refusal.status).not.toBe(0);
    expect(refusal.stderr).toContain(`Live writes require a verified release (runtime root ${root})`);
    const printed = refusal.stderr.match(/curl -fsSL .*?(?= Then rerun)/)?.[0];
    expect(printed).toContain(url);
    expect(run(source, 'state', 'status', '--config', file)).toContain(printed);
    const output = run('bash', '-o', 'pipefail', '-c', printed!);
    expect(output).toContain(`Launcher: ${launcher}`);
    const retry = command(source, ...args, ...actor);
    expect(retry.stderr).toContain(`rerun the original command with '${launcher}' --config '${file}'`);
    expect(run(source, 'state', 'status', '--config', file)).toContain(`'${launcher}' state initialize --config '${file}'`);
    expect(run(launcher, 'state', 'status', '--config', file)).toContain(`'${launcher}' state initialize --config '${file}'`);
  } else {
    run('curl', '--output', installer, url);
    expect(run('bash', installer)).toContain(`Launcher: ${launcher}`);
  }
  expect(readFileSync(calls, 'utf8').trim().split('\n').slice(1)).toEqual(
    ['release.json', 'i247.tgz.sha256', 'i247.tgz'].map(name => `${releases}/download/v${version}/${name}`),
  );
  expect(run(launcher, 'hello')).toContain('next: i247 setup');
  expect(run(launcher, 'setup')).toContain('i247 init --draft');
  expect(run(launcher, '--version').trim()).toBe(sha);
  const current = readlinkSync(join(root, 'current'));
  initialize(launcher, installation);
  if (streamed) return;
  const { base, tips } = changeUpstream();
  for (const [index, tip] of tips.entries()) {
    run('git', 'update-ref', 'refs/remotes/origin/main', tip);
    expect(run(launcher, 'state', 'bind', ...actor, '--key', 'coordinator', '--value', 'fixture-coordinator', '--text', `Controlled receipt ${index}`))
      .toContain('State bind: coordinator');
    expect(run('git', 'rev-parse', 'HEAD').trim()).toBe(base);
    expect(readlinkSync(join(root, 'current'))).toBe(current);
    expect(run(launcher, '--version').trim()).toBe(sha);
  }
  const nextSha = 'e'.repeat(40);
  const nextArchive = join(releaseFiles(nextSha, '0.2.1'), 'i247.tgz');
  const digest = createHash('sha256').update(readFileSync(nextArchive)).digest('hex');
  expect(run(launcher, 'update', '--runtime', root, '--config', file, '--artifact', nextArchive, '--sha', nextSha, '--digest', digest))
    .toContain(nextSha);
  const updated = readlinkSync(join(root, 'current'));
  expect(updated).not.toBe(current);
  expect(run(launcher, ...args, ...actor)).toContain('State initialize: already initialized');
  const provenance = join(updated, '.package-identity.json');
  writeFileSync(provenance, JSON.stringify({ sha, version: '0.2.1', digest }));
  expect(command(launcher, ...args, ...actor).stderr).toContain('Live writes require a verified release');
  expect(readlinkSync(join(root, 'current'))).toBe(updated);
}, 30000);

it('refuses replacing an active package without a configuration check', () => {
  const artifact = join(releaseFiles(), 'i247.tgz');
  const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
  const pin = { artifact, sha, digest };
  const log = () => {};
  expect(updatePackage(root, undefined, pin, log)).toMatchObject({ sha, restartRequired: false });
  const current = readlinkSync(join(root, 'current'));
  expect(() => updatePackage(root, undefined, pin, log)).toThrow('existing runtime requires --config');
  expect(readlinkSync(join(root, 'current'))).toBe(current);
});

function pinnedTransport(repository: string, revision: string, archive: string) {
  const bin = join(temp.path, 'pinned-transport');
  mkdirSync(bin);
  const git = run('which', 'git').trim();
  const installer = join(bin, 'install-from-ref.ts');
  writeFileSync(installer, `import { spawnSync } from 'node:child_process';
const [, , protocol, root, config, sha] = process.argv;
if (protocol !== '1' || sha !== process.env.I247_TEST_REVISION) process.exit(1);
const result = spawnSync(process.execPath, [
  process.env.I247_TEST_INSTALLER, process.env.I247_TEST_ARCHIVE,
  sha, process.env.I247_TEST_DIGEST, process.env.I247_TEST_VERSION, root, config, 'json',
], { stdio: 'inherit' });
process.exit(result.status ?? 1);
`);
  writeFileSync(join(bin, 'git'), `#!/bin/bash
set -eu
if [[ "$1" == clone ]]; then
    [[ "$*" == "clone --no-hardlinks --no-checkout -- $I247_TEST_SOURCE "* ]]
    mkdir -p "$6/tools/package"
    cp "$I247_TEST_PIN_INSTALLER" "$6/tools/package/install-from-ref.ts"
    touch "$6/controlled-checkout"
elif [[ -f controlled-checkout ]]; then
    if [[ "$1" == checkout ]]; then
        [[ "$*" == "checkout --detach $I247_TEST_REVISION" ]]
    else
        [[ "$*" == "rev-parse HEAD" ]]
        echo "$I247_TEST_REVISION"
    fi
else
    exec "$I247_TEST_GIT" "$@"
fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  env = {
    ...env, PATH: `${bin}:${env.PATH}`, I247_TEST_GIT: git,
    I247_TEST_SOURCE: repository, I247_TEST_REVISION: revision, I247_TEST_ARCHIVE: archive,
    I247_TEST_PIN_INSTALLER: installer, I247_TEST_INSTALLER: resolve('dist/runtime/package-install-main.js'),
    I247_TEST_VERSION: version, I247_TEST_DIGEST: createHash('sha256').update(readFileSync(archive)).digest('hex'),
  };
}

it('follows the exact checkout pin for a dev-only config before any issue or PR exists', () => {
  const repository = resolve('.');
  const revision = run('git', '-C', repository, 'rev-parse', 'HEAD').trim();
  pinnedTransport(repository, revision, join(releaseFiles(revision), 'i247.tgz'));
  run('git', 'init', '-q');
  const installation = emptyInstallation(true);
  const { actor, initialize: args, file } = installation;
  const source = join(repository, 'bin/i247');
  const main = join(repository, 'dist/main.js');
  const refusal = command(process.execPath, main, ...args, ...actor);
  expect(refusal.status).not.toBe(0);
  const expected = `'${source}' update --runtime '${root}' --config '${file}' --ref ${revision} --repo '${repository}'`;
  const printed = refusal.stderr.match(/install its package with: (.*?) Then retry/)?.[1];
  expect(printed).toBe(expected);
  expect(run(process.execPath, main, 'state', 'status', '--config', file)).toContain(expected);
  const launcher = join(root, 'bin/i247');
  run('bash', '-c', printed!);
  expect(run(launcher, '--version').trim()).toBe(revision);
  initialize(launcher, installation);
}, 30000);
