import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Resolve local paths and Markdown heading anchors without network observations. */
export function docLinkError(document: string, link: string): string[] {
  if (/^[a-z][a-z\d+.-]*:/i.test(link)) return [];
  try {
    const [file, anchor] = decodeURIComponent(link).split('#');
    const target = file ? resolve(dirname(document), file) : document;
    if (!existsSync(target)) return [`Broken link: ${link}`];
    if (anchor && target.endsWith('.md') && !headingIds(readFileSync(target, 'utf8')).includes(anchor)) return [`Broken anchor: ${link}`];
    return [];
  } catch (error) {
    return [`Invalid link ${link}: ${String(error)}`];
  }
}

function headingIds(source: string): string[] {
  const counts = new Map<string, number>();
  return [...source.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)].map(match => {
    const slug = match[1].toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-');
    const count = counts.get(slug) ?? 0;
    counts.set(slug, count + 1);
    return slug + (count ? `-${count}` : '');
  });
}
