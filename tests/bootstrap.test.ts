import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { startupContext } from '../src/bootstrap.js';
import { runCli } from '../src/cli.js';
import { configuration } from './fixture.js';

describe('self-sufficient startup context', () => {
  it('declares a separate Terra coordinator while preserving worker defaults and T3 runtime selection', () => {
    const config = configuration();
    expect(config.profiles.default).toEqual({ provider: 'codex', model: 'configured-in-t3' });
    expect(config.profiles.coordinator).toEqual({ provider: 'codex', model: 'gpt-6.1-terra' });
    for (const specialist of ['implementer', 'reviewer', 'acceptor', 'observer']) {
      expect(config.roles[specialist].profile).toBe('default');
      expect(JSON.parse(startupContext(config, specialist, 'sample')).profile.model).toBe('configured-in-t3');
    }
    const startup = JSON.parse(startupContext(config, 'coordinator', 'sample'));
    expect(startup.profile).toEqual({ id: 'coordinator', provider: 'codex', model: 'gpt-6.1-terra' });
    expect(startup.authority).toContain('Guidance only');
    expect(startup.coordinationPolicy.handoff).toContain('Preserve selected T3 model/options');
    expect(startup.profile).not.toHaveProperty('options');
  });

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

  it('routes worker results and independent decisions to their own role-bound commands', () => {
    const config = configuration();
    const worker = JSON.parse(startupContext(config, 'implementer', 'sample')).prReadiness;
    expect(worker.completion).toContain('task-update');
    for (const role of ['reviewer', 'acceptor']) {
      const context = JSON.parse(startupContext(config, role, 'sample'));
      expect(context.prReadiness.completion).toContain('task-decision');
      expect(context.prReadiness.completion).not.toContain('task-update');
      expect(context.tools).toContain('github.decision');
      expect(context.prReadiness.check).toContain('CONTRACT=');
    }
    expect(JSON.parse(startupContext(config, 'coordinator', 'sample')).prReadiness.completion).toBeNull();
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
    const { coordinationPolicy: policy, tools, profile } = JSON.parse(startupContext(config, 'director', 'sample'));
    expect(policy.scope).toContain('Never implement code, perform domain analysis or review');
    for (const invariant of ['native T3 schedule tools', 'current configuration and owner instructions', 'Persist the returned schedule ID together with its owning coordinator thread/session', 'reuse that owner-bound schedule ID on resume', 'not delivery or receipt']) {
      expect(policy.wakeup.join(' ')).toContain(invariant);
    }
    for (const invariant of ['current agent reply/completion event or tick', 'production.overview', 'exact-revision evidence, readiness, blockers and their owners', 'Advance ready configured transitions through the state machine', 'never authorizes polling delegate task_status', 'free compatible capacity', 'keep unknown capacity unknown', 'Dispatch all ready bounded independent tasks', 'actual provider/runtime availability and configured capacity', 'without artificial global caps or per-spawn approval', 'isolated checkouts', 'one writer per conflicting checkout', 'avoid duplicate overlapping implementation', 'Serialize only conflicting integration', 'near checkpoint', 'A running status is not progress', 'prevent overlapping writers', 'independent verification and required checks', 'do not batch release candidates', 'newly unblocked work and merge opportunities', 'dependency and next trigger']) {
      expect(policy.events.join(' ')).toContain(invariant);
    }
    expect(JSON.stringify(policy)).not.toMatch(/15 minutes|Do not enable the alarm|its disabled state/);
    expect(policy.events.join(' ')).toContain('appropriate available or new owner');
    expect(policy.events.join(' ')).toContain('Release any conflicting writer before reassignment; do not revive a stopped worker');
    expect(JSON.stringify(policy)).not.toContain('existing worker owner');
    expect(JSON.parse(startupContext(config, 'director', 'sample')).prReadiness.when).toContain('Only the assigned writer publishes');
    expect(policy.handoff).toContain('native T3 dialogue tools');
    expect(policy.handoff).toContain('make context-get ROLE=<configured-role> PROJECT=<project>');
    expect(policy.handoff).toContain('concrete configured selectors');
    expect(policy.handoff).toContain('structured handoff data');
    expect(policy.handoff).toMatch(/use durable references to identify the current assigned owner; never auto-resume an explicitly stopped or superseded assignment by sending to its old thread\. Release conflicting writers before reassignment and keep one writer per resource/);
    expect(policy.intervention).toContain('never resume stopped work');
    expect(tools).toEqual(config.roles.director.tools);
    expect(profile).toEqual({ id: 'coordinator', provider: 'codex', model: 'gpt-6.1-terra' });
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
    const directory = fs.mkdtempSync(path.join(tmpdir(), 'bootstrap-readonly-'));
    try {
      const config = configuration();
      config.roles.worker = config.roles.reviewer;
      config.processes.feature.stages.review.role = 'worker';
      const configPath = path.join(directory, 'factory.yaml');
      fs.writeFileSync(configPath, stringify(config));
      const before = fs.readFileSync(configPath, 'utf8');
      const result = execFileSync('make', ['--no-print-directory', 'context-get', 'ROLE=worker', 'PROJECT=sample', `CONFIG=${configPath}`, `DB=${path.join(directory, 'forbidden.sqlite')}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      expect(JSON.parse(result)).toMatchObject({ role: 'worker', tools: config.roles.worker.tools });
      expect(fs.readFileSync(configPath, 'utf8')).toBe(before);
      expect(fs.existsSync(path.join(directory, 'forbidden.sqlite'))).toBe(false);
      expect(() => execFileSync('make', ['--no-print-directory', 'context-get', 'ROLE=worker', 'PROJECT='], { stdio: 'pipe' })).toThrow();
      expect(() => execFileSync('make', ['--no-print-directory', 'context-get', 'ROLE=', 'PROJECT=sample'], { stdio: 'pipe' })).toThrow();
    } finally {
      fs.rmSync(directory, { recursive: true });
    }
  }, 30000);
});
