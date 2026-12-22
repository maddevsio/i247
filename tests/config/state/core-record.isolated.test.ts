import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stateInstallation } from '../../fixtures/configuration/state-installation.js';
import { preserveRecoveryEvidence, readCoreRecord } from '../../../src/config/state/core-record.js';

vi.mock('node:fs', async original => {
  const actual = await original<typeof fs>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

it.each([null, false, 'unreadable record', { installation: false }])('rejects invalid core structure without fabricating identity from %j', raw => {
  const { temp } = stateInstallation(), path = join(temp.path, 'core.json');
  fs.writeFileSync(path, JSON.stringify(raw));
  expect(() => readCoreRecord(path, 10000)).toThrow('Invalid managed state schema');
});

it('propagates an actual read failure instead of treating inaccessible core records as missing', () => {
  const { temp } = stateInstallation(), path = join(temp.path, 'core.json');
  fs.writeFileSync(path, '{}');
  vi.mocked(fs.readFileSync).mockImplementationOnce(() => { throw Object.assign(new Error('inaccessible'), { code: 'EACCES' }); });
  expect(() => readCoreRecord(path, 10000)).toThrow('inaccessible');
});

it('preserves the validated owner profile record when another core section requires recovery', () => {
  const { store, temp } = stateInstallation();
  const { state } = store.initialize();
  const path = join(temp.path, 'corrupt-core.json');
  fs.writeFileSync(path, JSON.stringify({ ...state, guards: false }));
  try {
    readCoreRecord(path, 10000);
    throw new Error('Expected invalid core record');
  } catch (error) {
    expect(error).toHaveProperty('evidence.ownerProfiles', { required: true });
    delete state.ownerProfiles;
    preserveRecoveryEvidence(state, (error as { evidence: Partial<typeof state> }).evidence);
    expect(state.ownerProfiles).toEqual({ required: true });
  }
});
