import { z } from 'zod';
import { observeDeliveryTarget } from '../github/delivery-target.js';
import { ciApi } from './api.js';
import type { CiEvidence } from './evidence.js';

const treeSchema = z.object({ truncated: z.literal(false), tree: z.array(z.object({ path: z.string() })) });

/** A workflow endpoint can hide inaccessible resources behind a 404. Confirm against readable trees. */
export function workflowAbsent(error: unknown, evidence: CiEvidence) {
  if (!/\bHTTP 404\b/.test(String((error as { stderr?: unknown })?.stderr)) || !evidence.base_ref) return false;
  const root = `repos/${evidence.repository}`;
  const defaultBranch = observeDeliveryTarget(root, ciApi);
  const target = evidence.base_ref === defaultBranch.ref ? defaultBranch : observeDeliveryTarget(root, ciApi, evidence.base_ref);
  const path = `.github/workflows/${evidence.workflow}`;
  return [...new Set([defaultBranch.sha, target.sha])].every(sha => {
    const { tree } = treeSchema.parse(ciApi(`${root}/git/trees/${sha}?recursive=1`));
    return !tree.some(entry => entry.path === path);
  });
}

export function bootstrapWorkflowGuidance(evidence: CiEvidence) {
  return {
    command: null,
    next: `Workflow ${evidence.workflow} is absent on the default branch and target ${evidence.base_ref}. Use the owner-led bootstrap PR route with the target's authorized checks, then dispatch ordinary exact-candidate CI once the workflow is on the default branch.`,
  };
}
