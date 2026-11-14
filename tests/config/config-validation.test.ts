import { expect, it } from 'vitest';
import { validateConfigReferences } from '../../src/config/config-validation.js';
import { ConfigValidationError } from '../../src/config/config-diagnostics.js';
import { configuration } from '../fixtures/config-fixture.js';

it('explains duplicate criteria even when only one decision outcome exists', () => {
  const config = configuration();
  const settings = config.projects.example.githubReadiness!;
  settings.taskDefaults!.outcomes = settings.taskDefaults!.outcomes.filter(row => row.id !== 'TASK-ACCEPTANCE');
  settings.decisions!.acceptance.criterion = 'TASK-REVIEW';
  expect(() => validateConfigReferences(config, process.cwd())).toThrow(ConfigValidationError);
  expect(() => validateConfigReferences(config, process.cwd())).toThrow('projects.example.githubReadiness.decisions.acceptance.criterion: Decision criteria must be unique');
});
