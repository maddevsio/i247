import { z } from 'zod';
import { acEvidence, acEvidenceDescription } from '../pr/pr-body-input.js';

export const acEvidenceExample = JSON.stringify([
  { id: 'AC-01', status: 'verified', evidence: ['https://github.com/example/project/actions/runs/123'], remaining: '' },
]);

export const acEvidenceOption = z.string().min(1).optional().meta({
  description: acEvidenceDescription,
  examples: [acEvidenceExample],
  contentMediaType: 'application/json',
  contentSchema: z.toJSONSchema(acEvidence),
});
