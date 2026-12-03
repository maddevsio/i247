import { expect, it } from 'vitest';
import { scenario } from '../fixtures/task-new-fixture.js';

it('refuses omitted creation state before any observation or publication', () => {
  const s = scenario();
  expect(() => s.own({ state: undefined })).toThrow('task-new requires --state auto|backlog');
  const index = s.args.indexOf('--state');
  expect(() => s.run([], s.args.filter((_, i) => i !== index && i !== index + 1))).toThrow('schema-valid');
  expect(s.gh).not.toHaveBeenCalled();
});
