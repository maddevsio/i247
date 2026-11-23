import { execFileSync } from 'node:child_process';
import { beforeEach, vi } from 'vitest';
import * as scenario from './github-update/scenario.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

beforeEach(() => {
  vi.mocked(execFileSync).mockReset();
  scenario.updateState.f = scenario.githubFixture();
});

export const { updateState, settings, tool, update, decide, base, result, assign, decision, unassignedIssue12, actors, candidateSha, previousSha, configuration, githubFixture, canonicalState, canonicalText, bodyTime, taskUrl } = scenario;
