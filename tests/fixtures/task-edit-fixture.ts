import { execFileSync } from 'node:child_process';
import * as files from 'node:fs';
import { expect, onTestFinished, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { coreStore } from '../../src/config/state/core-store.js';
import * as bodyState from './github-update/legacy-issue-body.js';
import * as taskFixtures from './github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

export const template = '## Problem / goal\n\nNew requirements.\n\n## In scope\n\nSafe editing.\n\n## Out of scope\n\nMigration.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.\n';
export const execution = '<!-- project-24-7:execution:start -->\r\nHistorical projection\r\n<!-- project-24-7:execution:end -->';
export function editing(transport: Parameters<typeof taskFixtures.githubFixture>[0] = 'test-spy') {
  const temp = temporaryDirectory('task-edit-');
  onTestFinished(() => { vi.restoreAllMocks(); temp.remove(); });
  const f = taskFixtures.githubFixture(transport);
  if (transport === 'test-spy') initializeEditRepository(f.config.root);
  const path = `${temp.path}/config.json`;
  const input = `${temp.path}/edit.md`;
  files.writeFileSync(path, JSON.stringify(f.config));
  files.writeFileSync(input, template);
  f.issues.get(8)!.body = `${execution}\n\n${bodyState.replaceBodyState(template.replace('New requirements.', 'Original requirements.'), f.state())}`;
  const setState = f.setState;
  f.setState = (state, body = f.issues.get(8)!.body) => setState(state, body);
  const output: string[] = [];
  const args = ['task-edit', '--config', path, '--role', 'coordinator', '--session', 'root', '--issue', '8', '--input-file', input, '--state', 'auto'];
  const run = (extra: string[] = [], base = args) => runCli([...base, ...extra], text => output.push(text));
  return { f, path, input, output, args, run };
}
function initializeEditRepository(root: string) {
  const options = { cwd: root, stdio: 'pipe' as const };
  execFileSync('git', ['init', '--quiet'], options);
  execFileSync('git', [
    '-c', 'user.name=Task edit fixture', '-c', 'user.email=fixture@example.test',
    '-c', 'commit.gpgSign=false', 'commit', '--quiet', '--allow-empty', '-m', 'fixture',
  ], options);
}

export function localizedEditing(transport?: Parameters<typeof editing>[0]) {
  const scenario = editing(transport);
  const headings = ['Проблема / цель', 'В рамках', 'Вне рамок', 'Критерии готовности'];
  scenario.f.config.githubReadiness!.taskSections = headings;
  files.writeFileSync(scenario.path, JSON.stringify(scenario.f.config));
  return { ...scenario, headings };
}

export function interruptRequirementsPatch(s: ReturnType<typeof editing>, observe: () => void) {
  s.f.hook((endpoint, patch) => {
    if (!(patch && endpoint.endsWith('/issues/8'))) {
      return;
    }

    observe();
    throw new Error('Requirement PATCH interrupted');
  });
  expect(() => s.run()).toThrow('Requirement PATCH interrupted');
  s.f.hook();
  return s.f.state().requests.at(-1)!;
}

export function clearIssueFacts(s: ReturnType<typeof editing>) {
  coreStore(s.f.config).update((state, save) => {
    delete state!.issueFacts![s.f.issues.get(8)!.html_url];
    save(state!);
  });
}
export function changeAtWrite(s: ReturnType<typeof editing>, at: number, change: () => void) {
  let writes = 0;
  s.f.afterWrite(() => { if (++writes === at) change(); });
  return () => writes;
}
