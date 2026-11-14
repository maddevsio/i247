import * as configFile from '../../src/config/tracked-config.js';
import { expect, it } from 'vitest';
import { expectSingleRefusal, mainProcessFixture } from '../fixtures/main-fixture.js';


it('refuses branch writes with a single runtime diagnostic before any external write', () => {
  const directory = mainProcessFixture('branch-write-');
  try {
    const config = configFile.readTrackedConfig('tests/fixtures/factory.yaml');
    delete config.projects.i247.operational;
    const path = directory.file('config.json', JSON.stringify(config));
    const result = directory.run(['--quiet', '--config', path, '--project', 'i247', '--role', 'implementer', '--session', 'builder', '--issue', '181', 'task-start'], { env: { PATH: '' }, encoding: 'utf8', timeout: 30000 });
    expectSingleRefusal(result);
    expect(result.stderr).toContain('refused: Live writes require a verified release; use ');
  } finally { directory.remove(); }
});
