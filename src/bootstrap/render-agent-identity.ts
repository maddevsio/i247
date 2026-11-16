type Identity = { role: string; workCycle: number; owner: string; sessionId: string };

/** Render known identities once, without changing canonical JSON or cascading alias replacements. */
export function aliasText(identities: Identity[]) {
  const aliases = new Map<string, string>();
  for (const identity of identities) {
    const alias = identity.owner;
    for (const value of [identity.owner, identity.sessionId]) if (value) aliases.set(value, alias);
  }
  if (!aliases.size) return (value: string) => value;
  const alternatives = [...aliases.keys()].sort((a, b) => b.length - a.length).map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?<![A-Za-z0-9_-])(?:${alternatives.join('|')})(?![A-Za-z0-9_-])`, 'g');
  return (value: string) => value.replace(pattern, match => aliases.get(match)!);
}
