import { z } from 'zod';
import { deliveryTargetRef } from '../github/delivery-target.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { github, type ReadinessConfig } from '../pr/observation.js';
import type { taskCheckout } from './checkout.js';

const heads = 'refs/heads/';
const openPulls = z.array(z.object({ number: githubNumberSchema }));

export function observeUnpublishedBase(settings: ReadinessConfig, context: ReturnType<typeof taskCheckout>, branch: string, sha: string) {
  const root = `repos/${settings.repository}`;
  const owner = settings.repository.split('/')[0];
  const head = encodeURIComponent(`${owner}:${branch.slice(heads.length)}`);
  const pulls = openPulls.parse(github(`${root}/pulls?state=open&head=${head}&per_page=1`));
  if (pulls.length) throw new VerbRefusal('An open PR uses the bound branch; cleanup refused');
  const baseRef = heads + deliveryTargetRef(root, github, settings.delivery?.targetBranch);
  if (baseRef === branch) throw new VerbRefusal('Cleanup cannot remove the delivery base branch');
  const baseSha = remoteBaseSha(context, baseRef, branch);
  try {
    context.git('--no-replace-objects', 'merge-base', '--is-ancestor', sha, baseSha);
  } catch {
    throw new VerbRefusal('Local commits are not proven preserved in the live delivery base; cleanup refused');
  }
  return { kind: 'no-pr' as const, baseRef, baseSha, sha, done: false };
}

function remoteBaseSha(context: ReturnType<typeof taskCheckout>, baseRef: string, branch: string) {
  const origin = context.verifiedOrigin();
  let refs: string;
  try {
    refs = context.git('ls-remote', '--refs', '--', origin, baseRef, branch);
  } catch {
    throw new VerbRefusal('Remote branch evidence unavailable; cleanup refused');
  }
  const entries = refs.split('\n').map(line => line.split('\t'));
  if (entries.some(([, ref]) => ref === branch)) throw new VerbRefusal('A same-name remote branch exists; cleanup refused');
  const parsed = commitShaSchema.safeParse(entries[0][0]);
  if (entries.length !== 1 || entries[0][1] !== baseRef || !parsed.success) throw new VerbRefusal('Live delivery base ref unavailable or ambiguous; cleanup refused');
  return parsed.data;
}
