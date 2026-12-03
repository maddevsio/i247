import { DatabaseSync } from 'node:sqlite';
import { chmodSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { initializedInstallation, stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { mainOutput } from '../fixtures/input/main-output.js';
import { workReceipts } from '../../src/state/work-receipts.js';

const head = 'a'.repeat(40), replacement = 'b'.repeat(40);

function sql(path: string, statement: string) {
  const db = new DatabaseSync(path);
  try { db.exec(statement); }
  finally { db.close(); }
}

function archive(path: string, repository: string) {
  sql(path, `
    PRAGMA user_version = 1;
    CREATE TABLE workflow_schema (id INTEGER, revision INTEGER);
    INSERT INTO workflow_schema VALUES (1, 15);
    CREATE TABLE workflow_assignment (run TEXT, issue INTEGER);
    INSERT INTO workflow_assignment VALUES ('interrupted', 8);
    CREATE TABLE workflow_candidate (run TEXT, repository TEXT, pr INTEGER, head TEXT);
    INSERT INTO workflow_candidate VALUES ('interrupted', '${repository}', 9, '${head}');
    CREATE TABLE workflow_implementer (run TEXT, thread TEXT, environment TEXT);
    INSERT INTO workflow_implementer VALUES ('interrupted', 'worker', 'test');
    CREATE TABLE workflow_queue_checkpoint (run TEXT, progress TEXT);
    INSERT INTO workflow_queue_checkpoint VALUES ('interrupted', '{"replacementHead":"${replacement}"}');
    CREATE TABLE workflow_revision_decision (run TEXT, head TEXT, purpose TEXT, verdict TEXT);
    INSERT INTO workflow_revision_decision VALUES ('interrupted', '${head}', 'review', 'passed'),
      ('interrupted', '${replacement}', 'review', 'pending');
  `);
  chmodSync(path, 0o600);
}

it('recovers the interrupted candidate, same-head decision and implementer, and reads the restored file after reopening', async () => {
  const s = stoppedInstallation();
  const source = join(s.temp.path, 'legacy.sqlite'), target = join(s.temp.path, 'receipts.sqlite');
  archive(source, s.config.githubReadiness!.repository);
  s.config.githubReadiness!.testFixture = true;
  writeFileSync(s.file, stringify(s.config));
  const run = mainOutput();
  const invoke = (subcommand: string, ...args: string[]) => run('state', subcommand, '--config', s.file,
    '--role', 'coordinator', '--session', 'operator', ...args);
  expect(await invoke('work-import', '--key', target, '--value', source)).toMatchObject({ exit: 0, stdout: 'State work-import: 1 recovered checkpoint(s)\n' });
  expect(await invoke('work-read', '--value', target)).toMatchObject({ exit: 0, stdout: `#8 · PR #9 · ${head} · 1 decision(s)\n` });
  const first = await invoke('work-read', '--value', target, '--format', 'json');
  expect(JSON.parse(first.stdout)).toMatchObject([{ issue: 8, pr: 9, head, thread: 'worker', environment: 'test',
    progress: { replacementHead: replacement }, decisions: [{ head, purpose: 'review', verdict: 'passed' }] }]);
  expect(await invoke('work-import', '--key', target, '--value', source)).toMatchObject({ exit: 0 });
  const restored = join(s.temp.path, 'restored.sqlite');
  copyFileSync(target, restored);
  expect(await invoke('work-read', '--value', restored, '--format', 'json')).toEqual(first);
  sql(source, 'DELETE FROM workflow_queue_checkpoint');
  const selected = join(s.temp.path, 'selected.sqlite');
  expect(await invoke('work-import', '--key', selected, '--value', source, '--pr', '9', '--sha', head)).toMatchObject({ exit: 0 });
  expect(workReceipts(s.config, selected)).toMatchObject([{ head, thread: 'worker', progress: null, decisions: [{ verdict: 'passed' }] }]);
  expect(() => workReceipts(s.config, selected, source, { pr: 9, sha: replacement })).toThrow('exactly one work receipt');
  sql(source, "UPDATE workflow_implementer SET thread = 'different'");
  expect(() => workReceipts(s.config, target, source)).toThrow('Different work receipts');
  expect(() => workReceipts(stoppedInstallation().config, target)).toThrow('Foreign work receipt');
  sql(target, 'PRAGMA user_version = 2');
  expect(() => workReceipts(s.config, target)).toThrow('Unsupported work receipt schema');
});

it('refuses unsafe or unsupported input without writing a receipt', () => {
  const s = stoppedInstallation(), config = s.config;
  const source = join(s.temp.path, 'legacy.sqlite'), target = join(s.temp.path, 'receipts.sqlite');
  archive(source, config.githubReadiness!.repository);
  expect(() => workReceipts(config, '')).toThrow('Select the private');
  expect(() => workReceipts(config, s.store.directory)).toThrow('outside managed state');
  expect(() => workReceipts(config, join(s.store.directory, 'receipt.sqlite'))).toThrow('outside managed state');
  const publicDir = join(s.temp.path, 'public');
  mkdirSync(publicDir, { mode: 0o755 });
  expect(() => workReceipts(config, join(publicDir, 'receipt.sqlite'))).toThrow('private backup directory');
  const other = initializedInstallation();
  expect(() => workReceipts(other.config, target, source)).toThrow('OWNER STOP');
  expect(() => workReceipts(config, target, s.temp.path)).toThrow('bounded SQLite');
  const bounded = { ...config, state: { ...config.state, maxAreaBytes: 4096 } };
  expect(() => workReceipts(bounded, target, source)).toThrow('bounded SQLite');
  chmodSync(source, 0o644);
  expect(() => workReceipts(config, target, source)).toThrow('private, bounded');
  chmodSync(source, 0o600);
  writeFileSync(source + '-wal', '');
  expect(() => workReceipts(config, target, source)).toThrow('standalone SQLite backup');
  rmSync(source + '-wal');
  sql(source, "UPDATE workflow_candidate SET repository = 'foreign/project'");
  expect(() => workReceipts(config, target, source)).toThrow('another repository');
  sql(source, 'PRAGMA user_version = 2');
  expect(() => workReceipts(config, target, source)).toThrow('Unsupported archived work schema');
  sql(source, 'PRAGMA user_version = 1; UPDATE workflow_schema SET revision = 16');
  expect(() => workReceipts(config, target, source)).toThrow('Unsupported archived work schema');
  s.store.update((state, save) => { state!.lifecycle = 'uninitialized'; save(state!); });
  expect(() => workReceipts(config, target)).toThrow('Initialize or restore managed state');
  expect(() => workReceipts(config, target, source)).toThrow('OWNER STOP');
});
