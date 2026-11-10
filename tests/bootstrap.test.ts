import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { startupContext } from '../src/bootstrap.js';
import { runCli } from '../src/cli.js';
import { configuration } from './fixture.js';

describe('self-sufficient startup context', () => {
  it('derives each configured role instruction and process from capabilities without a task prompt', () => {
    const config = configuration();
    for (const [roleId, role] of Object.entries(config.roles)) {
      const output = startupContext(config, roleId, 'sample');
      const context = JSON.parse(output);
      expect(context).toMatchObject({ version: 1, kind: 'startup-context', role: roleId,
        tools: role.tools, project: { id: 'sample', context: config.projects.sample.context },
        capacity: { quota: 'unknown' } });
      expect(context.instructions).toHaveLength(role.tools.length);
      expect(context.instructions.every((instruction: string) => instruction.length > 20)).toBe(true);
      expect(context.policies.join(' ')).toContain('optional');
      expect(context.authority).toContain('no assignment is claimed');
      expect(Buffer.byteLength(output)).toBeLessThanOrEqual(16384);
    }
    expect(JSON.parse(startupContext(config, 'reviewer', 'sample')).stages).toEqual([
      { processId: 'feature', stageId: 'review', transitions: config.processes.feature.stages.review.transitions },
    ]);
    expect(JSON.parse(startupContext(config, 'observer', 'sample')).stages).toEqual([]);
    config.roles.builder = config.roles.implementer;
    delete config.roles.implementer;
    config.processes.feature.stages.implementation.role = 'builder';
    expect(JSON.parse(startupContext(config, 'builder', 'sample')).instructions.join(' ')).toContain('Implement assigned work');
  });

  it('rejects unknown and inherited registry names and fails oversized context without truncating policies', () => {
    const config = configuration();
    for (const name of ['missing', 'constructor', '__proto__', 'toString']) {
      expect(() => startupContext(config, name, 'sample')).toThrow('Unknown role');
      expect(() => startupContext(config, 'reviewer', name)).toThrow('Unknown project');
    }
    config.projects.sample.context.product = 'я'.repeat(10000);
    expect(() => startupContext(config, 'implementer', 'sample')).toThrow('exceeds 16384 bytes');
  });

  it('has a read-only CLI contract with no DB, session, task or free prompt argument', () => {
    const outputs: string[] = [];
    const write = (text: string) => { outputs.push(text); };
    const args = ['--config', 'examples/factory.yaml', '--role', 'reviewer', '--project', 'sample', 'context-get'];
    runCli(args, write);
    expect(JSON.parse(outputs[0]).role).toBe('reviewer');
    for (const flag of ['--config', '--role', '--project']) {
      const incomplete = args.slice();
      incomplete.splice(incomplete.indexOf(flag), 2);
      expect(() => runCli(incomplete, write)).toThrow('requires --config');
    }
    for (const extra of [['--db', '/unused.sqlite'], ['--session', 'forged'], ['free prompt'], ['--task', 'guess']]) {
      expect(() => runCli([...args, ...extra], write)).toThrow();
    }
    expect(outputs).toHaveLength(1);
  });

  it('bootstraps through Make with a configured arbitrary role and no runtime state writes', () => {
    const directory = mkdtempSync(join(tmpdir(), 'bootstrap-readonly-'));
    try {
      const config = configuration();
      config.roles.worker = config.roles.reviewer;
      config.processes.feature.stages.review.role = 'worker';
      const path = join(directory, 'factory.yaml');
      writeFileSync(path, stringify(config));
      const before = readFileSync(path, 'utf8');
      const result = execFileSync('make', ['--no-print-directory', 'context-get', 'ROLE=worker', 'PROJECT=sample', `CONFIG=${path}`, `DB=${join(directory, 'forbidden.sqlite')}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      expect(JSON.parse(result)).toMatchObject({ role: 'worker', tools: config.roles.worker.tools });
      expect(readFileSync(path, 'utf8')).toBe(before);
      expect(existsSync(join(directory, 'forbidden.sqlite'))).toBe(false);
      expect(() => execFileSync('make', ['--no-print-directory', 'context-get', 'ROLE=worker', 'PROJECT='], { stdio: 'pipe' })).toThrow();
      expect(() => execFileSync('make', ['--no-print-directory', 'context-get', 'ROLE=', 'PROJECT=sample'], { stdio: 'pipe' })).toThrow();
    } finally {
      rmSync(directory, { recursive: true });
    }
  }, 30000);
});
