import { startupFactory } from '../../src/onboarding/startup-factory.js';
import { runStart } from '../../src/onboarding/start.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as YAML from 'yaml';
import * as files from 'node:fs';
import { join } from 'node:path';
import { startupFixture, withStartupFixture } from '../fixtures/onboarding/startup.js';
import { probe } from '../../src/onboarding/process.js';
vi.mock('../../src/onboarding/process.js', async importOriginal => ({ ...await importOriginal<typeof import('../../src/onboarding/process.js')>(), probe: vi.fn() }));
vi.mock('../../src/native/native-catalog.js', async importOriginal => ({ ...await importOriginal<typeof import('../../src/native/native-catalog.js')>(), nativeCatalog: vi.fn(() => ({ field: { id: 'p', options: [] }, types: [] })), nativeOption: vi.fn() }));
afterEach(() => { vi.resetAllMocks(); vi.useRealTimers(); });
function ready() {
  vi.mocked(probe).mockImplementation((cmd, args) => cmd === 'node' ? 'v24.0.0' : args.includes('defaultBranchRef') ? JSON.stringify({ defaultBranchRef: { name: 'main' } }) : args[0] === '--host' ? JSON.stringify({ thread: { threadId: 'actual-thread', runCount: 1 } }) : 'available');
}

it('requires observed default-branch bootstrap files and an OWNER merge', () => {
  withStartupFixture(fixture => {
    expect(startupFactory(fixture.config, 'target', 'selector')).toMatchObject({ step: 'bootstrap', checked: expect.stringContaining('OWNER') });
    ready();
    const original = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((cmd, args, cwd) => args[1]?.includes('Makefile') ? undefined : original(cmd, args, cwd));
    expect(startupFactory(fixture.config, 'target', 'selector').step).toBe('bootstrap');
  });
});

it('provisions a handover store and verifies configured issue access before coordinator startup', () => {
  ready();
  withStartupFixture(fixture => {
    expect(startupFactory(fixture.config, 'target', 'selector').next).toContain('gh issue create');
    fixture.config.projects.target.handover = { driver: 'github', issue: 12 };
    const original = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((cmd, args, cwd) => args[0] === 'issue' ? undefined : original(cmd, args, cwd));
    expect(startupFactory(fixture.config, 'target', 'selector').next).toContain('gh issue view 12');
    ready();
    const result = startupFactory(fixture.config, 'target', 'selector');
    expect(result.step).toBe('coordinator-launch');
    expect(result.prompt).toContain('--role \'dispatcher\'');
    expect(result.prompt).toContain('explicit owner-approved scope');
    files.writeFileSync(fixture.path, YAML.stringify(fixture.config));
    const output: string[] = [];
    runStart(cliInput(['start', '--config', fixture.path], text => output.push(text)));
    expect(output.join('')).toContain('prompt:');
  });
});

it('requires readable setup and a recent successful scheduler pass before done', () => {
  ready();
  vi.useFakeTimers().setSystemTime(1000000);
  const fixture = startupFixture();
  const project = fixture.config.projects.target;
  try {
    project.handover = { driver: 'github', issue: 12 };
    project.scheduling = { command: ['custom-t3', '--host'], senderTag: 'factory', threads: { dispatcher: 'actual-thread' }, schedules: {} };
    const original = vi.mocked(probe).getMockImplementation()!;
    vi.mocked(probe).mockImplementation((cmd, args, cwd) => cmd === 'custom-t3' ? undefined : original(cmd, args, cwd));
    expect(startupFactory(fixture.config, 'target', 'selector').next).toContain('thread show');
    for (const response of ['invalid', '{}']) {
      vi.mocked(probe).mockImplementation((cmd, args, cwd) => cmd === 'custom-t3' ? response : original(cmd, args, cwd));
      expect(startupFactory(fixture.config, 'target', 'selector').step).toBe('coordinator-launch');
    }
    ready();
    expect(startupFactory(fixture.config, 'target', 'selector').step).toBe('scheduling');
    project.scheduling.schedules.flow = { intervalSeconds: 300, sensors: ['flow'], audience: ['dispatcher'], condition: 'threshold' };
    expect(startupFactory(fixture.config, 'target', 'selector').next).toBe('i247 schedule loop selector');
    files.mkdirSync(join(fixture.root, '.state'));
    const path = join(fixture.root, '.state/schedule.json');
    for (const at of [0, 1000001, 'invalid']) {
      files.writeFileSync(path, JSON.stringify({ [JSON.stringify(['flow', 'dispatcher', 'actual-thread'])]: { at, failed: false } }));
      expect(startupFactory(fixture.config, 'target', 'selector').step).toBe('schedules');
    }
    const key = JSON.stringify(['flow', 'dispatcher', 'actual-thread']);
    const receipt = { at: 999999, data: 'digest', active: true, failed: true };
    files.writeFileSync(path, JSON.stringify({ [key]: receipt }));
    expect(startupFactory(fixture.config, 'target', 'selector')).toMatchObject({ step: 'schedules', next: 'i247 schedule loop selector', checked: expect.stringContaining('failed or uncertain delivery') });
    expect(startupFactory(fixture.config, 'target', 'selector').checked).toContain('when the schedule is due');
    vi.advanceTimersByTime(300001);
    expect(startupFactory(fixture.config, 'target', 'selector').next).toBe('i247 schedule loop selector');
    files.writeFileSync(path, JSON.stringify({ [key]: { ...receipt, at: Date.now(), failed: false } }));
    expect(startupFactory(fixture.config, 'target', 'selector').next).toBe('done');
    files.writeFileSync(path, JSON.stringify({ [key]: { at: Date.now() } }));
    expect(startupFactory(fixture.config, 'target', 'selector').step).toBe('schedules');
  } finally { fixture.remove(); }
});
