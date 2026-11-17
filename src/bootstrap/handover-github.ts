import { z } from 'zod';
import { githubPages } from '../pr/pr-observation.js';
import { handoverRecordSchema, type HandoverDriver } from './handover-records.js';

const marker = '<!-- i247:handover -->';

/** Historical comments are a read-only import source; normal checkpoints live in core state. */
export function githubHandoverDriver(repository: string, issue: number): Pick<HandoverDriver, 'read'> {
  const endpoint = `repos/${repository}/issues/${issue}/comments`;
  return {
    read: () => githubPages(endpoint, z.object({ body: z.string() }))
      .filter(comment => comment.body.startsWith(marker))
      .map(comment => {
        const [metadata, ...text] = comment.body.slice(marker.length).split('\n');
        return handoverRecordSchema.parse({ ...JSON.parse(metadata), text: text.join('\n').trim() });
      }),

  };
}
