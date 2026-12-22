import { writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig, withConfigSnapshot } from '../../src/config/file.js';
import { applyOperational } from '../../src/config/operational-values.js';
import { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { startupFixture } from '../fixtures/onboarding/startup.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { observeT3ScheduleDestination, writeT3Schedule } from '../../src/ade/t3/observe.js';

vi.mock('../../src/ade/t3/observe.js', { spy: true });

let project: ReturnType<typeof startupFixture>;
let external: ReturnType<typeof temporaryDirectory>;
let path: string;
let promptFile: string;
const prompt = 'Проверьте очередь.\n\n  Report blockers.';
const file = 'coordinator-tick.md';

beforeEach(() => {
  project = startupFixture();
  external = temporaryDirectory('external-config-');
  path = join(external.path, 'factory.yaml');
  promptFile = join(project.root, file);
  writeFileSync(promptFile, `${prompt}\n`);
});

afterEach(() => {
  external.remove();
  project.remove();
});

function configure(source: Record<string, unknown>, backend = 't3', cadence = { interval: '15m' }) {
  writeFileSync(path, stringify({
    ...project.config, root: relative(external.path, project.root),
    scheduling: { command: ['t3'], schedules: { tick: {
      backend, owner: 'dispatcher', audience: ['dispatcher'], ...cadence,
      contents: { kind: 'prompt', ...source },
    } } },
  }));
}

const observed = () => scheduleStatus(loadConfig(path)).schedules[0];

it.each(['t3', 'orca', 'ade'])('resolves inline, relative and absolute sources to the same %s schedule revision', backend => {
  configure({ prompt: `${prompt}\n` }, backend);
  const inline = observed();
  configure({ file }, backend);
  const relativeRow = observed();
  configure({ file: promptFile }, backend);
  expect(observed()).toEqual(relativeRow);
  expect(relativeRow.expectedRevision).toBe(inline.expectedRevision);
  expect(relativeRow.procedure.modelInput).toBe(prompt);
  expect(relativeRow.desired.timing).toEqual({ kind: 'interval', intervalSeconds: 900 });
});

it('captures text per invocation and refreshes the schedule revision on the next invocation', () => {
  configure({ file });
  const originalDirectory = process.cwd();
  try {
    process.chdir(external.path);
    const prior = withConfigSnapshot(() => {
      const row = observed();
      writeFileSync(promptFile, 'Updated text\n');
      const updated = applyOperational(loadConfig(path), project.config.id, { 'scheduling.command': ['custom-t3'] });
      expect(updated.scheduling!.command).toEqual(['custom-t3']);
      expect(scheduleStatus(updated).schedules[0].procedure.modelInput).toBe(prompt);
      expect(observed().expectedRevision).toBe(row.expectedRevision);
      return row.expectedRevision;
    });
    expect(observed().procedure.modelInput).toBe('Updated text');
    expect(observed().expectedRevision).not.toBe(prior);
  } finally { process.chdir(originalDirectory); }
});

it.each([
  [{ file, prompt }, 'Specify exactly one'],
  [{}, 'Specify exactly one'],
  [{ file: 'missing.md' }, 'missing.md'],
  [{ file: 'https://example.com/prompt.md' }, 'https://example.com/prompt.md'],
  [{ file: '.' }, 'Cannot read UTF-8 prompt file'],
  [{ file: '  ' }, 'Invalid local file path'],
])('refuses an invalid prompt source before schedule apply', async (source, reason) => {
  configure(source);
  const apply = async () => runCli(['schedule', 'apply', '--id', 'tick', '--config', path, '--role', 'dispatcher', '--session', 'fixture'], vi.fn());
  const error = await apply().catch((failure: Error) => failure.message);
  expect(error).toContain('scheduling.schedules.tick.contents');
  expect(error).toContain(reason);
  expect(error).not.toContain(prompt);
  expect(observeT3ScheduleDestination).not.toHaveBeenCalled();
  expect(writeT3Schedule).not.toHaveBeenCalled();
});

it.each([Buffer.from([0xff]), Buffer.from(' '.repeat(16_001)), Buffer.from('x'.repeat(16_001))])(
  'names the owning field and absolute path when reading invalid text',
  bytes => {
    configure({ file });
    writeFileSync(promptFile, bytes);
    expect(() => loadConfig(path)).toThrow(/scheduling\.schedules\.tick\.contents\.file/);
    expect(() => loadConfig(path)).toThrow(promptFile);
  },
);

it('reports invalid and conflicting schedule interval settings', () => {
  configure({ file }, 't3', { interval: 'later' });
  expect(() => loadConfig(path)).toThrow(/scheduling\.schedules\.tick\.interval: Invalid duration/);
  writeFileSync(path, stringify({ ...project.config, scheduling: { command: ['t3'], schedules: {
    tick: { interval: '15m', timing: { kind: 'interval', intervalSeconds: 900 } },
  } } }));
  expect(() => loadConfig(path)).toThrow(/scheduling\.schedules\.tick\.interval: Conflicting/);
});
