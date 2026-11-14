import { expect, it } from 'vitest';
import * as ownerConfig from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';

it.each([
  ['policy', 'taskReadyLabel'],
  ['projects', 'example', 'policy', 'taskWaitingLabel'],
  ['projects', 'example', 'policy', 'taskBacklogLabel'],
  ['projects', 'example', 'githubReadiness', 'issueStateLabels', 'in-progress', 'name'],
  ['projects', 'example', 'githubReadiness', 'stateLabels', 'in-progress', 'name'],
])('rejects native-field duplicates in configured labels at %j', (...path) => {
  const config = configuration();
  let target = config as unknown as Record<string, unknown>;
  for (const key of path.slice(0, -1)) target = target[key] as Record<string, unknown>;
  for (const name of ['priority:high', 'PRIORITY:custom', 'blocked', 'Blocked', 'priority', 'type', 'kind', 'parent', 'dependencies', 'parent:123']) {
    target[path.at(-1)!] = name;
    expect(() => ownerConfig.parseConfig(config)).toThrow('Label duplicates native GitHub task metadata');
  }
  target[path.at(-1)!] = 'category:custom';
  expect(() => ownerConfig.parseConfig(config)).not.toThrow();
});
