import { expect, it } from 'vitest';
import { copyConfigSource, selectedConfigSource } from '../../src/config/config-source.js';
import { configuration } from '../fixtures/config-fixture.js';

it('does not fabricate selected-file provenance when copying an in-memory configuration', () => {
  const source = structuredClone(configuration()), target = structuredClone(source);
  expect(copyConfigSource(source, target)).toBe(target);
  expect(selectedConfigSource(target)).toBeNull();
});
