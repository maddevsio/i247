import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';

it.each(['topN', 'historyDays'])('rejects nonpositive and noninteger conflicts %s in config', field => {
  for (const value of [0, -2, 1.5, '3']) {
    const config = { ...configuration(), sensors: { conflicts: { [field]: value } } };
    expect(() => parseConfig(config)).toThrow(`sensors.conflicts.${field}`);
  }
});
