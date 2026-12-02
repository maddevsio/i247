import { parse } from 'yaml';
import { ciApi } from './api.js';
import type { CiEvidence } from './evidence.js';

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export function workflowDispatchRef(evidence: Pick<CiEvidence, 'identity' | 'base_ref'>, candidateRef: string) {
  return evidence.identity === 'merge-result' ? evidence.base_ref ?? candidateRef : candidateRef;
}

/** Check the workflow on the ref that will actually receive the dispatch. */
export function dispatchContractGuidance(evidence: CiEvidence, ref: string, candidate = false) {
  if (!evidence.base_ref || !ref) return null;
  const target = workflowDispatchRef(evidence, ref);
  const { content } = ciApi(`repos/${evidence.repository}/contents/.github/workflows/${evidence.workflow}?ref=${encodeURIComponent(target)}`) as { content: string };
  const workflow = parse(Buffer.from(content, 'base64').toString('utf8')) as { on?: { workflow_dispatch?: { inputs?: object } } } | null;
  const inputs = workflow?.on?.workflow_dispatch?.inputs ?? {};
  const required = ['expected_sha', 'candidate_short_sha', 'candidate_ref', 'candidate_pr',
    ...(evidence.identity === 'merge-result' ? ['expected_merge', 'expected_base', 'merge_short_sha', 'base_short_sha'] : []),
    ...(candidate ? ['runner_lane'] : [])];
  if (required.every(key => Object.hasOwn(inputs, key))) return null;
  const command = `gh workflow run ${quote(evidence.workflow!)} --repo ${quote(evidence.repository!)} --ref ${quote(ref)}`;
  return { command, next: `target ${target} has no candidate-dispatch contract; for the bootstrap PR dispatch its own branch workflow: ${command}` };
}
