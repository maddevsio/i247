import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { storagePath } from '../../src/platform/storage-path.js';
import * as aliases from '../../src/github/repository-alias.js';
import { runtimeRoot } from '../../src/runtime/verified-runtime.js';
import * as bodies from '../fixtures/github-update/legacy-issue-body.js';
import { canonicalState, canonicalText, taskUrl } from '../fixtures/github-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

afterEach(() => vi.unstubAllEnvs());

it('uses fresh i247 storage and retains legacy storage across restart and competing new directories', () => {
  const temp = temporaryDirectory('rename-storage-');
  try {
    vi.stubEnv('HOME', temp.path);
    vi.stubEnv('HARNESS_RUNTIME', undefined);
    vi.stubEnv('I247_RUNTIME', undefined);
    expect(runtimeRoot()).toBe(join(temp.path, '.local/share/i247/runtime'));
    for (const base of [join(temp.path, '.cache'), join(temp.path, '.local/share')]) {
      expect(storagePath(base)).toBe(join(base, 'i247'));
      const legacy = join(base, 'project-24-7');
      mkdirSync(legacy, { recursive: true });
      writeFileSync(join(legacy, 'state'), 'existing ownership and pointers');
      mkdirSync(join(base, 'i247'));
      for (let restart = 0; restart < 2; restart++) {
        expect(storagePath(base)).toBe(legacy);
        expect(readFileSync(join(storagePath(base), 'state'), 'utf8')).toBe('existing ownership and pointers');
      }
    }
    expect(runtimeRoot()).toBe(join(temp.path, '.local/share/project-24-7/runtime'));
    vi.stubEnv('HARNESS_RUNTIME', join(temp.path, 'explicit'));
    expect(runtimeRoot()).toBe(join(temp.path, 'explicit'));
    vi.stubEnv('I247_RUNTIME', join(temp.path, 'preferred'));
    expect(runtimeRoot()).toBe(join(temp.path, 'preferred'));
  } finally { temp.remove(); }
});

it('reads and republishes old issue identities using permanent marker IDs after cutover', () => {
  const state = canonicalState();
  state.issue = taskUrl().replace('/i247/', '/project-24-7/');
  const old = bodies.replaceBodyState(canonicalText, state);
  const read = bodies.readBodyState(old, taskUrl())!;
  expect(read.issue).toBe(state.issue);
  read.version++;
  const published = bodies.replaceBodyState(old, read);
  expect(bodies.readBodyState(published, taskUrl())?.version).toBe(2);
  expect(published).toContain('<!-- project-24-7:metadata:start -->');
  expect(bodies.readBodyState(bodies.replaceBodyState(canonicalText, canonicalState()), state.issue)?.issue).toBe(taskUrl());
  for (const url of [taskUrl(9), taskUrl().replace('github.com', 'evil.example'), taskUrl().replace('maddevsio', 'other')]) {
    expect(() => bodies.readBodyState(old, url)).toThrow('different issue');
  }
});

it('limits aliases to this repository and preserves local ownership keys', () => {
  for (const prefix of ['', 'https://github.com/', 'git@github.com:']) {
    expect(aliases.repositoryAlias(prefix + 'maddevsio/project-24-7.git')).toBe(prefix + 'maddevsio/i247.git');
  }
  expect(aliases.repositoryAlias('MadDevsIO/Project-24-7')).toBe('maddevsio/i247');
  for (const value of ['other/project-24-7', 'maddevsio/project-24-70', 'https://evil.example/maddevsio/project-24-7', 'https://github.com/other/maddevsio/project-24-7']) {
    expect(aliases.repositoryAlias(value)).toBe(value);
  }
  expect(aliases.repositoryStorageKey('maddevsio/i247')).toBe('maddevsio/project-24-7');
  expect(aliases.repositoryStorageKey('maddevsio/project-24-7')).toBe('maddevsio/project-24-7');
  expect(aliases.repositoryStorageKey('other/repo')).toBe('other/repo');
});
