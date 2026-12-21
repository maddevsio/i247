import { parse } from 'yaml';
import { ciApi } from './api.js';
import { bootstrapWorkflowGuidance, workflowAbsent } from './bootstrap-workflow.js';
import type { CiEvidence } from './evidence.js';

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** Check the resolved target branch workflow before advising or requesting candidate CI. */
export function dispatchContractGuidance(evidence: CiEvidence, ref: string, candidate = false, observedBase = evidence.base_ref) {
  if (!observedBase || !ref) return null;
  let content: string;
  try {
    ({ content } = ciApi(`repos/${evidence.repository}/contents/.github/workflows/${evidence.workflow}?ref=${encodeURIComponent(observedBase)}`) as { content: string });
  } catch (error) {
    const workflowEvidence = { ...evidence, base_ref: observedBase };
    if (workflowAbsent(error, workflowEvidence)) return bootstrapWorkflowGuidance(workflowEvidence);
    throw error;
  }
  // A head observation uses the PR base only to detect bootstrap absence.
  if (!evidence.base_ref) return null;
  const workflow = parse(Buffer.from(content, 'base64').toString('utf8')) as { on?: { workflow_dispatch?: { inputs?: object } } } | null;
  const inputs = workflow?.on?.workflow_dispatch?.inputs ?? {};
  const required = ['expected_sha', 'candidate_short_sha', 'candidate_ref', 'candidate_pr',
    ...(evidence.identity === 'merge-result' ? ['expected_merge', 'expected_base', 'merge_short_sha', 'base_short_sha'] : []),
    ...(candidate ? ['runner_lane'] : [])];
  if (required.every(key => Object.hasOwn(inputs, key))) return null;
  const command = `gh workflow run ${quote(evidence.workflow!)} --repo ${quote(evidence.repository!)} --ref ${quote(ref)}`;
  return { command, next: `target ${evidence.base_ref} has no candidate-dispatch contract; for the bootstrap PR dispatch its own branch workflow: ${command}` };
}
