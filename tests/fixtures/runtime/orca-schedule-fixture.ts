import { chmodSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, onTestFinished, vi } from 'vitest';
import { runCli } from '../../../src/cli/cli.js';
import { registerBinding } from '../../../src/config/state/bindings.js';
import { scheduleInstallation } from '../schedule-fixture.js';

vi.mock('node:child_process', { spy: true });

export const native = {
  backend: 'orca', owner: 'coordinator', audience: ['supervisor'],
  timing: { kind: 'interval', interval: '5m' }, contents: { kind: 'prompt', prompt: 'Inspect obligations' },
};

export async function orcaScheduleFixture() {
  const { config, file, store, temp } = scheduleInstallation();
  config.githubReadiness!.testFixture = true;
  const write = (trial: unknown) =>
    writeFileSync(file, JSON.stringify({ ...config, scheduling: { command: ['t3'], schedules: { trial } } }));
  write(native);
  registerBinding(config, 'coordinator', 'coordinator-thread', 'observed');
  registerBinding(config, 'supervisor', 'chat-id', 'observed', undefined, { backend: 'orca', sessionId: 'chat-id', surface: 'chat' });
  const cli = temp.path + '/registered orca cli';
  writeFileSync(cli, '');
  chmodSync(cli, 0o700);
  vi.stubEnv('ORCA_CLI_COMMAND', cli);
  vi.stubEnv('I247_INVOKED_LAUNCHER', '/opt/i247/bin/i247');
  const name = `i247:${store.read()!.installation.id}:trial`;
  const host = await mockHost(cli, name);
  const args = ['--config', file, '--id', 'trial'];
  const output = vi.fn();
  const apply = () => runCli(['schedule', 'apply', ...args, '--role', 'coordinator', '--session', 'coordinator-thread'], output);
  const admit = () => runCli(['schedule', 'admit', ...args], output);
  const status = () => runCli(['schedule', 'status', '--config', file], output);
  onTestFinished(() => { vi.unstubAllEnvs(); host.cleanup(); });
  return { ...host, config, store, file, apply, admit, status, output, write };
}

async function mockHost(cli: string, name: string) {
  const timer = { id: 'timer-id', name, enabled: false, rrule: '*/5 * * * *', prompt: native.contents.prompt,
    timezone: 'UTC', nextRunAt: null as number | null, precheck: { command: '' },
    bot: { botId: 'bot-id', runsIn: 'chat', chat: { sessionId: 'chat-id' } } };
  const faults = { scheduleError: '', createLost: true, duplicate: false, paused: false, closed: false, ignoreEdit: false, badShow: false, loseCreate: false, driftOnEnable: false, lostBot: false };
  const unrelated = { id: 'unrelated', name: 'Unrelated automation' };
  let onRead: () => void = () => {};
  let created = false;
  let runs: unknown[] = [];
  const real = (await vi.importActual<typeof import('node:child_process')>('node:child_process')).spawnSync;
  const commands: string[][] = [];
  vi.mocked(spawnSync).mockImplementation((command, args, options) => {
    if (command !== cli) return real(command, args, options);
    const words = args as string[];
    commands.push(words);
    const [group, verb] = words;
    const reply = (result: unknown, status = 0) => ({ status, stdout: JSON.stringify({ ok: status === 0, result }),
      stderr: '', pid: 1, output: [], signal: null });
    if (group === 'bot') return reply(verb === 'list'
      ? { bots: [{ id: 'bot-id', name: 'test', paused: faults.paused }] }
      : { chats: [{ id: 'chat-id', closed: faults.closed }] });
    if (verb === 'list') {
      return reply({ automations: automationList(timer, unrelated, created, faults.duplicate) });
    }
    if (verb === 'show') return reply({ automation: automationReadback(timer, faults) });
    if (verb === 'runs') { onRead(); return reply({ runs }); }
    if (verb === 'create') {
      expect(words).toContain('--disabled');
      expect(words).toContain('chat:chat-id');
      if (faults.scheduleError) return { ...reply(null, 1), stdout: JSON.stringify({
        ok: false, error: { code: 'invalid_argument', message: faults.scheduleError },
      }) };
      const flag = (name: string) => words[words.indexOf(name) + 1];
      timer.rrule = flag('--trigger');
      timer.timezone = flag('--timezone');
      timer.precheck.command = words[words.indexOf('--precheck') + 1];
      created = !faults.loseCreate;
      return faults.createLost ? reply(null, 1) : reply({ automation: timer });
    }
    if (verb === 'edit') {
      expect(words[2]).toBe(timer.id);
      if (!faults.ignoreEdit) timer.enabled = words.includes('--enabled');
      if (timer.enabled && faults.driftOnEnable) timer.timezone = 'Europe/Moscow';
      return reply({ automation: timer });
    }
    throw new Error(words.join(' '));
  });
  return { timer, commands, faults, creations: () => commands.filter(words => words[1] === 'create').length, onRuns: (fn: () => void) => { onRead = fn; }, setRuns: (value: unknown[]) => { runs = value; },
    cleanup: () => vi.mocked(spawnSync).mockImplementation(real) };
}

function automationList<T extends { id: string; name: string }>(timer: T, unrelated: { id: string; name: string }, created: boolean, duplicate: boolean) {
  const records = created ? [timer, unrelated] : [unrelated];
  if (duplicate) records.push({ ...timer, id: 'other-id' });
  return records;
}

function automationReadback<T extends { id: string }>(timer: T, faults: { badShow: boolean; lostBot: boolean }) {
  if (faults.badShow) return { ...timer, id: 'other-id' };
  return faults.lostBot ? { ...timer, bot: undefined } : timer;
}
