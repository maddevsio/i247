import { dirname, resolve } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { operationalScenario } from '../operational-config-fixture.js';
import { cliInput } from '../../../src/cli/cli-input.js';
import { runConfigCli } from '../../../src/cli/config-cli.js';

export function applicationScenario() {
  const s = operationalScenario();
  s.config.projects.example.root = resolve(s.temp.path, 'project');
  mkdirSync(s.config.projects.example.root);
  s.config.projects.example.delivery = { ...s.config.projects.example.delivery, strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } };
  s.config.projects.example.scheduling = { command: ['fake-t3'], alias: 'scheduler', threads: { coordinator: 'configured-thread' }, schedules: {} };
  const persist = () => {
    for (const [key, path] of Object.entries(s.config.projects.example.context)) {
      const target = resolve(s.config.projects.example.root, path);
      mkdirSync(key === 'directory' ? target : dirname(target), { recursive: true });
      if (key !== 'directory') writeFileSync(target, 'Consumer context');
    }
    for (const role of Object.values(s.config.roles)) role.context = [];
    writeFileSync(s.file, stringify(s.config));
  };
  persist();
  const apply = (extra: string[] = []) => {
    let result = '';
    runConfigCli(cliInput(['config', 'apply', '--project', 'example', '--config', s.file, '--role', s.config.topology.coordinator, '--session', 'actual', '--format', 'json', ...extra], text => { result += text; }, true));
    return JSON.parse(result);
  };
  return { ...s, apply, persist };
}
