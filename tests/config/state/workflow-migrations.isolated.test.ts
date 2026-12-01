import { dirname, join } from 'node:path';
import { cpSync, existsSync, writeFileSync } from 'node:fs';
import type { FactoryConfig } from '../../../src/config/config.js';
import { stringify } from 'yaml';
import { expect, it, onTestFinished, vi } from 'vitest';
import { migrateWorkflowDatabase, workflowDatabasePath } from '../../../src/config/state/workflow-migrations.js';
import { assertManagementRunning, currentManagementRun, managementKey, recordManagementRun, recordWorkflowAssignment, stopManagement } from '../../../src/runtime/management-state.js';
import * as receipts from '../../../src/runtime/workflow-receipts.js';
import { prepareWorkflowState, workflowDecisionPolicyMarker } from '../../../src/runtime/prepare-runtime-state.js';
import { startupFixture, withStartupFixture } from '../../fixtures/onboarding/startup.js';
import { selectPriorWorkflowSchema } from './fixtures/prior-workflow-schema.js';

const Open = process.getBuiltinModule('node:sqlite').DatabaseSync;
const run = () => ({ runId: 'retained', workflow: 'i247-management', status: 'running' });

function selectManagement(config: FactoryConfig, path: string) {
  config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' } } };
  writeFileSync(path, stringify(config));
}

it('creates schema once and preserves the exact run, assignment and STOP on upgrade', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const key = managementKey(path);
    const sqlite = workflowDatabasePath(config);
    await prepareWorkflowState(path);
    expect(existsSync(sqlite)).toBe(false);
    selectManagement(config, path);
    const release = dirname(path);
    cpSync('workflows', join(release, 'workflows'), { recursive: true });
    vi.stubEnv('T3CODE_HOME', join(release, 't3'));
    const argv = process.argv;
    process.argv = ['node', join(dirname(path), 'dist', 'runtime', 'prepare-runtime-state-main.js'), path];
    try {
      await expect(prepareWorkflowState(path, join(release, 'missing'))).rejects.toThrow('Could not install T3 workflows');
      await import('../../../src/runtime/prepare-runtime-state-main.js');
    }
    finally { process.argv = argv; vi.unstubAllEnvs(); }
    expect(existsSync(join(dirname(path), workflowDecisionPolicyMarker))).toBe(true);
    await expect(currentManagementRun(config, key)).rejects.toThrow('no confirmed launch receipt');
    await recordManagementRun(config, key, run);
    await recordWorkflowAssignment(config, key, 878, () => 'approved');
    await stopManagement(config, key);
    const database = new Open(sqlite);
    try {
      expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 });
      const terminal = vi.spyOn(receipts, 'verifyTerminalManagementRun').mockRejectedValueOnce(new Error('Task is paused at record-candidate'));
      await expect(prepareWorkflowState(path)).rejects.toThrow('Task is paused at record-candidate');
      expect(terminal).toHaveBeenCalledWith('retained', 'i247-management');
      terminal.mockRejectedValueOnce(new Error('Still waiting'));
      selectPriorWorkflowSchema(database, 1);
      database.prepare('INSERT INTO workflow_decision (run, purpose, head, thread, environment, verdict, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run('retained', 'review', 'old-head', 'reviewer', 'fixture', 'approve', 'Prior approval');
      await expect(prepareWorkflowState(path)).rejects.toThrow('Still waiting');
      expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 });
      expect(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'management_fact'").get()).toBeUndefined();
      expect(() => migrateWorkflowDatabase(sqlite, key)).toThrow('not checked');
      terminal.mockResolvedValue(undefined);
      await prepareWorkflowState(path);
      expect(terminal).toHaveBeenLastCalledWith('retained', 'i247-management');
      expect(database.prepare('SELECT COUNT(*) AS facts FROM management_fact').get()).toEqual({ facts: 0 });
      expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 });
      selectPriorWorkflowSchema(database, 0);
      expect(() => assertManagementRunning(config, path)).toThrow('schema version 0');
      await expect(recordWorkflowAssignment(config, key, 878, () => 'refused')).rejects.toThrow('run i247 update');
      expect(() => migrateWorkflowDatabase(sqlite, 'foreign-key')).toThrow('another workflow installation');
      expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 0 });
      await prepareWorkflowState(path);
      await prepareWorkflowState(path);
      expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 });
      expect(database.prepare('SELECT run FROM management_run').get()).toMatchObject({ run: 'retained' });
      expect(database.prepare('SELECT issue, requirements FROM workflow_assignment').get()).toMatchObject({ issue: 878, requirements: 'approved' });
      expect(database.prepare('SELECT revision FROM workflow_schema').get()).toEqual({ revision: 12 });
      expect(database.prepare('SELECT base, tested, notes FROM workflow_revision_decision').get()).toEqual({ base: '', tested: '', notes: 'Prior approval' });
      expect(() => assertManagementRunning(config, path)).toThrow('STOP is active');
    } finally { database.close(); vi.restoreAllMocks(); }
  });
});

it('refuses unknown or newer SQLite schemas without changing them', () => {
  const { config, path, remove } = startupFixture();
  const sqlite = workflowDatabasePath(config);
  const database = new Open(sqlite);
  onTestFinished(() => { database.close(); remove(); });
  database.exec('CREATE TABLE foreign_data (name TEXT); INSERT INTO foreign_data VALUES (\'retained\')');
  const migrate = () => migrateWorkflowDatabase(sqlite, managementKey(path));
  expect(migrate).toThrow('Unknown unversioned workflow SQLite schema');
  expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 0 });
  for (const version of [-1, 3, 99]) {
    database.exec(`PRAGMA user_version = ${version}`);
    expect(migrate).toThrow(`schema version ${version}`);
    expect(database.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: version });
  }
  expect(database.prepare('SELECT name FROM foreign_data').get()).toMatchObject({ name: 'retained' });
});


it('refuses legacy work after an additive preparation and rechecks newly recorded legacy runs on update', async () => {
  await withStartupFixture(async ({ config, path }) => {
    selectManagement(config, path);
    await prepareWorkflowState(path);
    const database = new Open(workflowDatabasePath(config));
    const key = managementKey(path);
    try {
      database.prepare('INSERT INTO management_run (key, run, workflow) VALUES (?, ?, ?)').run(key, 'legacy', 'i247-management');
      expect(() => database.prepare('INSERT INTO workflow_assignment (run, issue, requirements) VALUES (?, ?, ?)').run('legacy', 878, 'scope'))
        .toThrow('assignment requires the current exact-CI policy');
      expect(() => database.prepare('INSERT INTO workflow_decision (run, purpose, head, thread, environment, verdict, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run('legacy', 'review', 'head', 'reviewer', 'fixture', 'approve', 'prior format')).toThrow('decisions require the current exact-CI policy');
      const start = vi.fn(run);
      await expect(recordManagementRun(config, key, start)).rejects.toThrow('earlier decision policy');
      expect(start).not.toHaveBeenCalled();
      const terminal = vi.spyOn(receipts, 'verifyTerminalManagementRun').mockRejectedValueOnce(new Error('Active legacy run'));
      await expect(prepareWorkflowState(path)).rejects.toThrow('Active legacy run');
      expect(terminal).toHaveBeenCalledWith('legacy', 'i247-management');
      expect(database.prepare('SELECT run FROM management_run').get()).toEqual({ run: 'legacy' });
      terminal.mockRestore();
    } finally { database.close(); }
  });
});

it('reports a migration refusal from the prepared command and propagates an unexpected failure', async () => {
  await withStartupFixture(async ({ config, path }) => {
    selectManagement(config, path);
    const sqlite = workflowDatabasePath(config);
    const database = new Open(sqlite);
    try { database.exec('PRAGMA user_version = 99'); } finally { database.close(); }
    const exitCode = process.exitCode;
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const argv = process.argv;
    process.argv = ['node', join(dirname(path), 'dist', 'runtime', 'prepare-runtime-state-main.js'), path];
    try {
      vi.resetModules();
      await import('../../../src/runtime/prepare-runtime-state-main.js');
      expect(output).toHaveBeenCalledWith(expect.stringContaining('schema version 99'));
      expect(process.exitCode).toBe(1);
      writeFileSync(sqlite, 'invalid SQLite header');
      vi.resetModules();
      await expect(import('../../../src/runtime/prepare-runtime-state-main.js')).rejects.toThrow('file is not a database');
    } finally {
      process.argv = argv;
      process.exitCode = exitCode;
      output.mockRestore();
    }
  });
});

it('rolls back an earlier revision when a later schema migration fails', () => {
  const { config, path, remove } = startupFixture();
  const sqlite = workflowDatabasePath(config);
  const key = managementKey(path);
  migrateWorkflowDatabase(sqlite, key);
  const database = new Open(sqlite);
  onTestFinished(() => { database.close(); remove(); });
  selectPriorWorkflowSchema(database, 1);
  database.exec('CREATE TABLE workflow_revision_decision (conflict TEXT)');
  expect(() => migrateWorkflowDatabase(sqlite, key)).toThrow('workflow_revision_decision already exists');
  expect(database.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 });
  expect(database.prepare("SELECT name FROM sqlite_schema WHERE name IN ('management_fact', 'workflow_schema')").all()).toEqual([]);
  expect(database.prepare('PRAGMA table_info(management_run)').all().map(column => column.name)).not.toContain('exact_ci');
});
