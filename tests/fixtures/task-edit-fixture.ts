import * as files from 'node:fs';
import { afterEach, expect, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import * as bodyState from '../../src/publication/github-body.js';
import * as taskFixtures from './github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
export const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.restoreAllMocks(); });
export const template = '## Problem / goal\n\nNew requirements.\n\n## In scope\n\nSafe editing.\n\n## Out of scope\n\nMigration.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — make check and CI check green on the head SHA; independent review.\n';
export const execution = '<!-- project-24-7:execution:start -->\r\nHistorical projection\r\n<!-- project-24-7:execution:end -->';
export function editing() {
  const temp = temporaryDirectory('task-edit-');
  cleanups.push(() => temp.remove());
  const f = taskFixtures.githubFixture();
  const path = `${temp.path}/config.json`;
  const input = `${temp.path}/edit.md`;
  files.writeFileSync(path, JSON.stringify(f.config));
  files.writeFileSync(input, template);
  f.issues.get(8)!.body = `${execution}\n\n${bodyState.replaceBodyState(template.replace('New requirements.', 'Original requirements.'), f.state())}`;
  const setState = f.setState;
  f.setState = (state, body = f.issues.get(8)!.body) => setState(state, body);
  const output: string[] = [];
  const args = ['task-edit', '--config', path, '--project', 'example', '--role', 'coordinator', '--session', 'root', '--issue', '8', '--input-file', input, '--state', 'auto'];
  const run = (extra: string[] = [], base = args) => runCli([...base, ...extra], text => output.push(text));
  return { f, path, input, output, args, run };
}
export function localizedEditing() {
  const scenario = editing();
  const headings = ['Проблема / цель', 'В рамках', 'Вне рамок', 'Критерии готовности'];
  scenario.f.config.projects.example.githubReadiness!.taskSections = headings;
  files.writeFileSync(scenario.path, JSON.stringify(scenario.f.config));
  return { ...scenario, headings };
}

export function interruptRequirementsPatch(s: ReturnType<typeof editing>, observe: () => void) {
  let writes = 0;
  s.f.hook((endpoint, patch) => {
    if (patch && endpoint.endsWith('/issues/8') && ++writes === 2) {
      observe();
      throw new Error('Requirement PATCH interrupted');
    }
  });
  expect(() => s.run()).toThrow('Requirement PATCH interrupted');
  s.f.hook();
  return s.f.state().requests.at(-1)!;
}
export function changeAtWrite(s: ReturnType<typeof editing>, at: number, change: () => void) {
  let writes = 0;
  s.f.afterWrite(() => { if (++writes === at) change(); });
  return () => writes;
}
