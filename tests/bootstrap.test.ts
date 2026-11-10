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

  it('preserves project-scoped delegated decisions without granting runtime authority or weakening delivery gates', () => {
    const config = configuration();
    config.projects.other = { root: '/tmp/other', context: {} };
    for (const role of ['coordinator', 'implementer', 'reviewer']) {
      const context = JSON.parse(startupContext(config, role, 'sample'));
      expect(context.deliveryAuthority).toEqual(config.projects.sample.deliveryAuthority);
      const policy = context.policies.join(' ');
      for (const invariant of ['delegated decision is not a human action', 'current approved task',
        'exact independently reviewed revision', 'expected-head guarded merge', 'no admin or bypass',
        'real make check', 'Missing hosted checks are not green', 'ticks and resume']) {
        expect(policy).toContain(invariant);
      }
      expect(context.authority).toContain('Guidance only');
      expect(context.tools).toEqual(config.roles[role].tools);
    }
    expect(JSON.parse(startupContext(config, 'coordinator', 'other')).deliveryAuthority).toEqual({ kind: 'user' });
    const policy = JSON.parse(startupContext(config, 'coordinator', 'sample')).coordinationPolicy;
    expect(policy.events.join(' ')).toContain('configured delivery decision owner within its project scope');
  });

  it('assigns event-driven coordination duties only to the configured coordinator, including after rename', () => {
    const config = configuration();
    config.roles.director = config.roles.coordinator;
    delete config.roles.coordinator;
    config.topology.coordinator = 'director';
    const { coordinationPolicy: policy, tools } = JSON.parse(startupContext(config, 'director', 'sample'));
    expect(policy.scope).toContain('Never implement code, perform domain analysis or review');
    expect(policy.wakeup.join(' ')).toContain('native T3 schedule tools');
    expect(policy.wakeup.join(' ')).toContain('SQLite is the source of truth');
    expect(policy.wakeup.join(' ')).toContain('Persist the returned schedule ID together with its owning coordinator thread/session');
    expect(policy.wakeup.join(' ')).toContain('reuse that owner-bound schedule ID on resume');
    expect(policy.wakeup.join(' ')).toContain('not delivery or receipt');
    expect(policy.wakeup.join(' ')).toContain('pause, stop or production completion permits cleanup');
    expect(policy.events.join(' ')).toContain('tick OR agent reply/completion event');
    expect(policy.events.join(' ')).toContain('production.overview');
    expect(policy.events.join(' ')).toContain('exact-revision evidence, readiness, blockers and their owners');
    expect(policy.events.join(' ')).toContain('Advance ready configured transitions through the state machine');
    expect(policy.events.join(' ')).toContain('never authorizes polling delegate task_status');
    expect(policy.handoff).toContain('native T3 dialogue tools');
    expect(policy.handoff).toContain('make context-get ROLE=<configured-role> PROJECT=<project>');
    expect(policy.handoff).toContain('concrete configured selectors');
    expect(policy.handoff).toContain('structured handoff data');
    expect(policy.intervention).toContain('never resume stopped work');
    expect(tools).toEqual(config.roles.director.tools);
    for (const role of ['implementer', 'reviewer', 'acceptor', 'observer']) {
      expect(JSON.parse(startupContext(config, role, 'sample')).coordinationPolicy).toBeNull();
    }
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
    for (const extra of [['--db', '/unused.sqlite'], ['--session', 'forged'], ['--db', ''], ['--session', ''], ['free prompt'], ['--task', 'guess']]) {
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
