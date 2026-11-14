type Link = { offset: number; target: string } | { offset: number; error: string };
const label = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
const blank = (text: string) => text.replace(/[^\n]/g, ' ');

/** Resolve inline, full, collapsed and shortcut reference links while retaining source offsets. */
export function markdownLinks(source: string): Link[] {
  const links: Link[] = [];
  const definitions = new Map<string, string>();
  const codeFree = source.replace(/```[\s\S]*?```|`[^`]*`/g, blank);
  const definition = /^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(?:\n[ \t]*)?(?:<([^>\n]+)>|(\S+))(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/gm;
  for (const match of codeFree.matchAll(definition)) {
    const key = label(match[1]);
    if (!key) continue;
    const target = match[2] ?? match[3];
    if (!definitions.has(key)) definitions.set(key, target);
    links.push({ offset: match.index, target });
  }
  const body = codeFree.replace(definition, blank);
  const inline = /!?\[([^\]\n]*)\]\(\s*(?:<([^>\n]*)>|([^\s)]*))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
  for (const match of body.matchAll(inline)) links.push({ offset: match.index, target: match[2] ?? match[3] });
  for (const match of body.replace(inline, blank).matchAll(/!?\[([^\]\n]+)\](?:[ \t]*\[([^\]\n]*)\])?/g)) {
    const key = label(match[2] || match[1]);
    if (!key) continue;
    const target = definitions.get(key);
    if (target !== undefined) links.push({ offset: match.index, target });
    else if (match[2] !== undefined) links.push({ offset: match.index, error: `Undefined link reference: ${key}` });
  }
  return links;
}
