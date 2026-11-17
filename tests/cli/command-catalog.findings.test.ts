import { expect, it } from 'vitest';
import { roleCommands, commandHelp } from '../../src/cli/command-catalog.js';
import { localFindingActor } from '../../src/findings/finding-authority.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { writeFileSync } from 'node:fs';

it('advertises local reads independently of GitHub permissions while enforcing finding.write for mutation', () => {
  const s = initializedInstallation();
  const role = 'coordinator';
  s.config.roles[role].permissions = [];
  writeFileSync(s.file, JSON.stringify(s.config));
  const values = { config: s.file, project: s.config.id, role, session: 'actual' };
  expect(roleCommands(s.config, role).map(entry => entry.command)).toContain('i247 finding');
  expect(commandHelp(s.config, role, 'finding', s.config.id, s.file).flags).toContain('--operation');
  expect(localFindingActor(values, false).id).toBe(s.config.id);
  expect(() => localFindingActor(values, true)).toThrow('Forbidden: finding.write');
  s.config.roles[role].permissions = ['finding.write'];
  writeFileSync(s.file, JSON.stringify(s.config));
  expect(localFindingActor(values, true).id).toBe(s.config.id);
  expect(roleCommands(s.config, role).map(entry => entry.command)).not.toContain('i247 task-new');
});
