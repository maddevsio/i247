import type { ReadinessConfig } from '../pr/pr-observation.js';
import { readIssueFacts } from './installation-issue-state.js';

export function issueProtocolState(settings: Pick<ReadinessConfig, 'taskSections' | 'installation'>, issue: { body: string | null; html_url: string }) {
  return readIssueFacts(issue, settings.taskSections, settings.installation);
}
