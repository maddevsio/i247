type Row = { key: string; value: unknown; source: string };

/** Derive expectations from the public reference, never observed config show rows. */
export function operationalRows(reference: string, project: Record<string, unknown>, overrides: Row[] = []): Row[] {
  const rows: Row[] = [];
  for (const line of reference.split('\n')) {
    const [path, , fallback, operational] = line.split('\t');
    if (!path.startsWith('projects.*.') || operational !== 'yes' || path.includes('[]')) continue;
    const parts = path.slice('projects.*.'.length).split('.');
    const visit = (value: unknown, index: number, keys: string[]) => {
      if (index === parts.length) {
        const effective = value === undefined && fallback !== '—' ? JSON.parse(fallback) : value;
        if (effective !== undefined) rows.push({ key: keys.join('.'), value: effective, source: 'tracked' });
        return;
      }
      const object = value as Record<string, unknown> | undefined;
      const part = parts[index];
      for (const key of part === '*' ? Object.keys(object ?? {}) : [part]) visit(object?.[key], index + 1, [...keys, key]);
    };
    visit(project, 0, []);
  }
  for (const override of overrides) {
    const index = rows.findIndex(row => row.key === override.key);
    if (index < 0) throw new Error(`Recorded override is not a configured operational key: ${override.key}`);
    rows[index] = override;
  }
  return rows;
}
