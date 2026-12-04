import { issueProtocolState } from './github-issue-records.js';
import type { Actor } from '../config/authorization.js';
import { digest } from './github-requirements.js';
import type { FactoryConfig } from '../config/config.js';
import { z } from 'zod';
import { retryInput, issueResponse, type Update, type Decision } from '../task/github-update-input.js';
import { github } from '../pr/pr-observation.js';

const operationSelectors = z.looseObject({ action: z.string().optional(), projectId: z.string().optional() });

export function retainedOperation(config: FactoryConfig, input: z.infer<typeof retryInput>, tool: 'github.update' | 'github.decision'): unknown {
  if (config.id !== input.projectId) throw new Error('Project identity mismatch; no GitHub BODY contract for another installation');
  const settings = config.githubReadiness;
  if (!settings) throw new Error('Project has no GitHub BODY contract');
  const issue = issueResponse.parse(github(`repos/${settings.repository}/issues/${input.issue}`));
  const state = issueProtocolState(settings, issue);
  const receipt = state?.requests.find(r => r.id === input.requestId);
  if (!receipt?.operation || receipt.tool !== tool) throw new Error('Unknown/legacy retry receipt; provide the original request without inventing a new ID');
  const original = operationSelectors.parse(JSON.parse(receipt.operation));
  if (original.action === 'retry') throw new Error('Invalid recursive retry receipt');
  if (original.projectId === 'sample' && input.projectId === 'i247') original.projectId = input.projectId;
  return original;
}

/** Legacy receipts retain their original project selector in the request digest. */
export function retainedDigest(input: Update | Decision, actor: Actor, operation: string | undefined, hash: string) {
  return input.projectId === 'i247' && operation && operationSelectors.parse(JSON.parse(operation)).projectId === 'sample'
    ? digest({ actor, input: { ...input, projectId: 'sample' } }) : hash;
}
