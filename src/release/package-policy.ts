import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const launcher = 'bin/i247.mjs';
const explicit = [launcher, 'scripts/build/build.mjs', 'scripts/build/launcher-state.mjs', 'i247.bootstrap.yaml'];
const sourceDirectories = ['bin', 'scripts/build'];
const implicit = ['LICENSE', 'README.md', 'package.json'];
const distExclusions = [
  'dist/.build-stamp.json',
  'dist/code-quality/',
  'dist/npm-cache-scenarios.json',
  'dist/documentation/',
  'dist/test-progress/',
  'dist/quality/organisation-main.js',
  'dist/quality/organisation-main.js.map',
  'dist/quality/organisation-main.d.ts',
];
const rules = [...explicit, 'dist/', ...distExclusions.map(path => `!${path}`)];

type Manifest = { files?: unknown[]; bin?: Record<string, string>; browser?: string; main?: string; bundleDependencies?: boolean; bundledDependencies?: boolean };

function requireFile(root: string, path: string) {
  if (!existsSync(join(root, path)) || !lstatSync(join(root, path)).isFile()) {
    throw new Error(`Expected regular package file: ${path}`);
  }
}

function checkRules(manifest: Manifest) {
  if (!Array.isArray(manifest.files)) throw new Error('Unsafe package.json#files rule: missing files array');
  for (const rule of manifest.files) {
    if (!rules.includes(String(rule))) throw new Error(`Unsafe package.json#files rule: ${String(rule)}`);
  }
  for (const rule of rules) {
    if (!manifest.files.includes(rule)) throw new Error(`Missing package.json#files rule: ${rule}`);
  }
}

function checkMetadata(manifest: Manifest) {
  if (manifest.bin?.i247 !== launcher || Object.keys(manifest.bin).length !== 1) {
    throw new Error(`Unsafe package.json#bin: ${JSON.stringify(manifest.bin)}`);
  }
  for (const key of ['main', 'browser'] as const) {
    if (manifest[key] && !explicit.includes(manifest[key])) throw new Error(`Unsafe package.json#${key}: ${manifest[key]}`);
  }
  if (manifest.bundleDependencies !== true || manifest.bundledDependencies !== undefined) {
    throw new Error('Expected package.json#bundleDependencies to select all production dependencies');
  }
}

export function sourceInventory(root: string) {
  requireFile(root, 'package.json');
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Manifest;
  checkRules(manifest);
  checkMetadata(manifest);
  for (const path of readdirSync(root)) {
    if (/^(?:readme|copying|licen[cs]e)(?:$|\..*[^~$]$)/iu.test(path) && !implicit.includes(path)) {
      throw new Error(`Unexpected implicit package path: ${path}`);
    }
  }
  for (const path of [...explicit, ...implicit]) requireFile(root, path);
  const sourceLink = join(root, 'bin/i247');
  const exclusions = existsSync(sourceLink) && lstatSync(sourceLink).isSymbolicLink() ? ['bin/i247'] : [];
  for (const directory of sourceDirectories) {
    for (const path of filesAt(root, directory, exclusions)) {
      if (!explicit.includes(path)) throw new Error(`Unexpected package source path: ${path}`);
    }
  }
  return [...explicit, ...implicit];
}

function filesAt(root: string, path: string, exclusions: string[]): string[] {
  if (exclusions.includes(path) || exclusions.includes(`${path}/`)) return [];
  const stat = lstatSync(join(root, path));
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) throw new Error(`Unexpected package input type: ${path}`);
  return readdirSync(join(root, path)).flatMap(name => filesAt(root, `${path}/${name}`, exclusions));
}

export function builtInventory(root: string) {
  requireFile(root, 'dist/release.json');
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { dev?: boolean; optional?: boolean }>;
  };
  const bundles = Object.entries(lock.packages).filter(([path, entry]) => path.startsWith('node_modules/') && !entry.dev
    && (!entry.optional || existsSync(join(root, path))));
  const nested = bundles.map(([path]) => `${path}/node_modules/`);
  return [...filesAt(root, 'dist', distExclusions), ...bundles.flatMap(([path]) => {
    requireFile(root, `${path}/package.json`);
    return filesAt(root, path, nested);
  })];
}
