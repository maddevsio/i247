import { managedSection } from '../../../src/cli/markdown-source.js';
import { bodyStateSchema, type BodyState } from '../../../src/publication/github-body.js';
import { repositoryAlias } from '../../../src/github/repository-alias.js';

export const metadataStart = '<!-- project-24-7:metadata:start -->';
export const metadataEnd = '<!-- project-24-7:metadata:end -->';

/** Construct an old GitHub response for transition fixtures. */
export function replaceBodyState(body: string, state: BodyState) {
  const current = managedSection(body, metadataStart, metadataEnd);
  const block = [metadataStart, '<details><summary>Production metadata v1 (managed)</summary>', '', '```json',
    JSON.stringify(state, null, 2), '```', '</details>', metadataEnd].join('\n');
  return current ? body.slice(0, current.start) + block + body.slice(current.end) : `${block}\n\n${body}`;
}

export function readBodyState(body: string, issue: string) {
  const section = managedSection(body, metadataStart, metadataEnd)?.content;
  const payload = section && /```json\n([\s\S]*?)\n```/.exec(section)?.[1];
  if (!payload) return null;
  const state = bodyStateSchema.parse(JSON.parse(payload));
  if (repositoryAlias(issue) !== repositoryAlias(state.issue)) throw new Error('Historical fixture names a different issue');
  return state;
}
