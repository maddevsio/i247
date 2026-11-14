import { z } from 'zod';
import { githubExec } from '../github/github-process.js';
import { githubPages } from '../pr/pr-observation.js';
import { handoverRecordSchema, type HandoverDriver } from './handover-records.js';

const marker = '<!-- i247:handover -->';

/** One configured issue per project; comments are visible, portable append-only records. */
export function githubHandoverDriver(repository: string, issue: number): HandoverDriver {
  const endpoint = `repos/${repository}/issues/${issue}/comments`;
  return {
    read: () => githubPages(endpoint, z.object({ body: z.string() }))
      .filter(comment => comment.body.startsWith(marker))
      .map(comment => {
        const [metadata, ...text] = comment.body.slice(marker.length).split('\n');
        return handoverRecordSchema.parse({ ...JSON.parse(metadata), text: text.join('\n').trim() });
      }),
    append: record => {
      githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], {
        encoding: 'utf8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'],
        input: JSON.stringify({ body: marker + JSON.stringify({ role: record.role, session: record.session, recordedAt: record.recordedAt }) + '\n\n' + record.text }),
      });
    },
  };
}
