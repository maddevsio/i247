import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { configuration } from '../fixtures/config-fixture.js';
import { expect, it } from 'vitest';
import { deliveryLogPath, deliveryStep, deliverySteps } from '../../src/delivery/delivery-step-log.js';

it('appends one JSON line per step and reads only valid measurements', () => {
  const temp = temporaryDirectory('delivery-log-');
  try {
    const config = configuration(); config.root = temp.path;
    deliveryStep(config, { pr: 17, issue: 17, sha: 'a'.repeat(40), step: 'start' });
    deliveryStep(config, { pr: 17, issue: 17, sha: 'a'.repeat(40), step: 'batch-composed', members: [17, 18], run: 44, reason: 'fixture' });
    const path = deliveryLogPath(config);
    expect(path).toBe(join(temp.path, '.state', 'logs', 'delivery.jsonl'));
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0])).toMatchObject({ pr: 17, issue: 17, sha: 'a'.repeat(40), step: 'start', at: asymmetric.any(String) });
    expect(deliverySteps(config)).toHaveLength(2);

    writeFileSync(path, [lines[0], '', 'not json', JSON.stringify({ at: 'not-a-time', pr: 1, issue: 1, sha: 'a', step: 'x' }), lines[1], ''].join('\n'));
    expect(deliverySteps(config)).toHaveLength(2);
  } finally { temp.remove(); }
});

it('keeps delivery authoritative when the log cannot be written or read', () => {
  const temp = temporaryDirectory('delivery-log-');
  try {
    const config = configuration(); config.root = temp.path;
    mkdirSync(join(temp.path, '.state'), { recursive: true });
    writeFileSync(join(temp.path, '.state', 'logs'), 'not a directory');
    deliveryStep(config, { pr: 17, issue: 17, sha: 'a'.repeat(40), step: 'start' });
    expect(deliverySteps(config)).toEqual([]);
    config.root = join(temp.path, 'missing');
    expect(deliverySteps(config)).toEqual([]);
  } finally { temp.remove(); }
});
