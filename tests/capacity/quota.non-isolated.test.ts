import { expect, it } from 'vitest';
import { QuotaFailure, quotaReason } from '../../src/capacity/quota.js';

it('sanitizes recognized, absent-file and unrecognized quota failures', () => {
  expect(quotaReason(new QuotaFailure('not_logged_in'))).toBe('not_logged_in');
  expect(quotaReason(Object.assign(new Error('private path'), { code: 'ENOENT' }))).toBe('credentials_unavailable');
  expect(quotaReason(undefined)).toBe('schema_mismatch');
  expect(quotaReason(new Error('private provider data'))).toBe('schema_mismatch');
});
