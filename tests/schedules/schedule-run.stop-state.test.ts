import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runSchedules, scheduleRunner } from '../../src/schedules/schedule-run.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { resumeOwnerStop } from '../../src/state/state-resume.js';
import { runCli } from '../../src/cli/cli.js';
import { configuration } from '../fixtures/config-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('honors persisted STOP at new work and natural pass boundaries, then records explicit resume without restarting', async () => {
  const temp = temporaryDirectory('owner-stop-');
  try {
    const config = configuration(); config.root = temp.path + '/project'; mkdirSync(config.root);
    config.context = {}; for (const role of Object.values(config.roles)) role.context = [];
    config.state.directory = temp.path + '/managed';
    config.scheduling = schedulingSchema.parse({ command: ['unused-t3'], alias: 'factory', threads: {}, schedules: {
      wakeup: { backend: 't3', owner: config.topology.coordinator, audience: ['supervisor'],
        timing: { kind: 'once', at: '2026-11-17T00:00:00Z' }, contents: { kind: 'prompt', prompt: 'Observe only.' } },
    } });
    config.githubReadiness!.testFixture = true;
    const store = coreStore(config); store.initialize();
    store.update((state, save) => { state!.stop = { active: true, source: 'Explicit OWNER stop' }; save(state!); });
    const file = temp.path + '/config.yaml'; writeFileSync(file, stringify(config));
    expect(() => runCli(['task-start', '--config', file, '--project', 'example', '--role', 'implementer', '--session', 'actual', '--issue', '8'], () => {})).toThrow('OWNER STOP');
    const send = vi.fn();
    expect(await runSchedules(config, 'example', false, { driver: { send } })).toMatchObject({ stopped: { active: true }, messages: [] });
    expect(send).not.toHaveBeenCalled();
    expect(() => resumeOwnerStop(config, 'resume', 'source')).toThrow('owner-resume');
    expect(resumeOwnerStop(config, 'owner-resume:example', 'Explicit OWNER resume reference')).toMatchObject({ processesRestarted: false, sessionsCreated: false });
    expect(store.read()?.stop).toMatchObject({ active: false, source: 'Explicit OWNER resume reference' });
    expect(await runSchedules(config, 'example', false, { driver: { send } })).toMatchObject({ messages: [] });
    writeFileSync(store.directory + '/state.json', 'invalid core');
    expect(() => scheduleRunner(config, 'example')).toThrow();
    const dry = scheduleRunner(config, 'example', true); dry.release();
  } finally { temp.remove(); }
});
