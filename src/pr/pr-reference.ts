import { abbreviateCommitSha } from '../model/git-identity.js';

/** Render every PR evidence link through the same URL-derived label. */
export function prReference(ref: string): string {
  const url = new URL(ref);
  const parts = url.pathname.split('/');
  let label: string;
  if (parts[3] === 'actions' && parts[4] === 'runs') label = parts[6] === 'job' ? `job ${parts[7]}` : `run ${parts[5]}`;
  else if (['commit', 'tree', 'blob'].includes(parts[3])) {
    const [, , , , ref, ...path] = parts;
    const revision = ref.replace(/^[a-f0-9]{40}$/, abbreviateCommitSha);
    label = path.length ? `${path.join('/')}@${revision}` : revision;
  } else if (['issues', 'pull'].includes(parts[3])) label = `#${parts[4]}${url.hash ? ' comment' : ''}`;
  else label = url.pathname.slice(1) || url.hostname;
  const escaped = label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replaceAll('[', '&#91;').replaceAll(']', '&#93;');
  const target = ref.replaceAll('|', '%7C').replaceAll('(', '%28').replaceAll(')', '%29').replaceAll('<', '%3C').replaceAll('>', '%3E');
  return `[${escaped}](${target})`;
}
