import { resumeOwnerStop } from '../../../src/state/state-resume.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { operationalScenario } from '../operational-config-fixture.js';
import { selectedCliInput as cliInput } from '../input/selected-cli.js';
import { runConfigCli } from '../../../src/cli/config-cli.js';
import { z } from 'zod';

const configurationApplySchema = z.looseObject({
  revision: z.string(),
  change: z.looseObject({ baselineStatus: z.string() }),
  queueConsumption: z.looseObject({ status: z.string() }),
  announcement: z.looseObject({ status: z.string() }),
});

export function applicationScenario() {
  const s = operationalScenario();
  s.config.root = resolve(s.temp.path, 'project');
  mkdirSync(s.config.root);
  s.config.delivery = { ...s.config.delivery, strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } };
  s.config.workflow = readTrackedConfig('tests/fixtures/configuration/legacy-bootstrap.yaml').workflow;
  s.config.scheduling = { command: ['fake-t3'], alias: 'scheduler', threads: { coordinator: 'configured-thread' }, schedules: {} };
  const persist = () => {
    for (const [key, path] of Object.entries(s.config.context)) {
      const target = resolve(s.config.root, path);
      mkdirSync(key === 'directory' ? target : dirname(target), { recursive: true });
      if (key !== 'directory') writeFileSync(target, 'Consumer context');
    }
    for (const role of Object.values(s.config.roles)) role.context = [];
    writeFileSync(s.file, stringify(s.config));
  };
  s.config.state.directory = resolve(s.temp.path, 'installation-state');
  delete s.config.operational;
  coreStore(s.config).initialize();
  resumeOwnerStop(s.config, `owner-resume:${s.config.id}`, 'OWNER fixture instruction permits controlled consumer work');
  persist();
  function apply(): z.infer<typeof configurationApplySchema>;
  function apply(extra: string[]): unknown;
  function apply(extra: string[] = []): unknown {
    let result = '';
    runConfigCli(cliInput(['config', 'apply', '--config', s.file, '--role', s.config.workflow!.entry!.roles[0], '--session', 'actual', '--format', 'json', ...extra], text => { result += text; }, true));
    const response: unknown = JSON.parse(result);
    return extra.length ? response : configurationApplySchema.parse(response);
  }
  return { ...s, apply, persist };
}
