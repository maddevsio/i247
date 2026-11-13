import * as process from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { publishDeliveryReferences } from '../src/delivery-references.ts';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })); });
const base = 'a'.repeat(40);
const commit = 'b'.repeat(40);

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'delivery-references-'));
  roots.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/reference-main.ts'), '');
  const state = { live: base, changes: 'docs/reference/configuration.md', pending: commit, fail: '', clone: 0, pushes: 0, makes: 0 };
  const execute = vi.mocked(process.execFileSync).mockImplementation((command, args, options) => {
    const argv = args as string[];
    const cwd = (options as { cwd: string }).cwd;
    const verb = argv[0];
    if (state.fail === verb) throw new Error('controlled failure');
    if (command === 'make') { state.makes++; return ''; }
    if (verb === 'clone') { state.clone++; mkdirSync(argv.at(-1)!); }
    if (verb === 'push') {
      expect(existsSync(join(cwd, '../plan.json'))).toBe(true);
      expect(argv).toContain(`--force-with-lease=refs/heads/main:${base}`);
      state.pushes++;
      state.live = commit;
    }
    if (verb === 'rev-parse') return argv[1] === '--git-common-dir' ? join(root, '.git') : argv[1] === 'FETCH_HEAD' ? state.live : commit;
    if (verb === 'rev-list') return state.pending;
    if (verb === 'diff') return state.changes;
    return '';
  });
  const run = () => publishDeliveryReferences(root, 'example/repo', 'main', 'c'.repeat(40));
  const plan = () => join(root, '.git/factory-references', readdirSync(join(root, '.git/factory-references'))[0], 'plan.json');
  return { root, state, execute, run, plan };
}

it('skips repositories without the owned generator or a checkout', () => {
  const execute = vi.mocked(process.execFileSync);
  publishDeliveryReferences(undefined, 'example/repo', 'main', base);
  publishDeliveryReferences(tmpdir(), 'example/repo', 'main', base);
  expect(execute).not.toHaveBeenCalled();
});

it('persists a commit before leased push, observes readback and recovers after restart', () => {
  const f = fixture();
  // Readback sees the committed object, while the first observation needs publication.
  let reads = 0;
  const original = f.execute.getMockImplementation()!;
  f.execute.mockImplementation((...args) => {
    if ((args[1] as string[])[0] === 'rev-list') return reads++ ? '' : commit;
    return original(...args);
  });
  f.run();
  expect(JSON.parse(readFileSync(f.plan(), 'utf8'))).toEqual({ base, commit });
  f.run();
  expect(f.state).toMatchObject({ makes: 1, clone: 1, pushes: 1 });
});

it('records an unchanged generation without pushing', () => {
  const f = fixture();
  f.state.changes = '';
  f.state.pending = '';
  f.run();
  expect(JSON.parse(readFileSync(f.plan(), 'utf8'))).toEqual({ base, commit: base });
  expect(f.state.pushes).toBe(0);
});

it.each(['make', 'push', 'clone'])('requires explicit retry after %s failure', failure => {
  const f = fixture();
  f.state.fail = failure === 'make' ? 'references' : failure;
  expect(f.run).toThrow('explicitly retry the same deliver');
  expect(f.state.pushes).toBe(0);
  if (failure === 'push') {
    f.state.fail = '';
    f.state.pending = '';
    f.state.live = commit;
    f.run();
    expect(f.state.makes).toBe(1);
  }
});

it('refuses a changed remote base and invalid retained plans', () => {
  const f = fixture();
  f.state.fail = 'push';
  expect(f.run).toThrow('Reference publication');
  f.state.fail = '';
  f.state.live = 'd'.repeat(40);
  expect(f.run).toThrow('Reference publication');
  expect(f.state.makes).toBe(1);
  writeFileSync(f.plan(), '{}');
  expect(f.run).toThrow('Reference publication');
});

it('refuses unrelated staged paths and uncertain readback', () => {
  const f = fixture();
  f.state.changes = 'README.md';
  expect(f.run).toThrow('Reference publication');
  f.state.changes = 'docs/reference/workflow.md';
  expect(f.run).toThrow('Reference publication');
  expect(f.state.pushes).toBe(1);
});
