import { afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Adr } from '../src/adr-schema.ts';

export function adrRecord(overrides: Partial<Adr> = {}): Adr {
  return {
    id: '0042', title: 'Fixture decision', status: 'accepted', date: '2026-11-12',
    tags: ['cli'], decided_by: 'owner',
    issues: ['https://github.com/maddevsio/project-24-7/issues/291'],
    supersedes: [], superseded_by: null, ...overrides,
  };
}

export function adrSource(record: unknown) {
  return '---\n' + JSON.stringify(record) + '\n---\n\n' +
    ['Context', 'Decision', 'Why', 'Consequences'].map(h => `## ${h}\n\n- Evidence — ${h}.\n`).join('\n');
}

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true }); });

export function adrDirectory() {
  const root = mkdtempSync(join(tmpdir(), 'adr-'));
  roots.push(root);
  for (const name of ['active', 'archived']) mkdirSync(join(root, name));
  writeFileSync(join(root, 'tags.json'), '["cli"]');
  writeFileSync(join(root, 'archived', '.gitkeep'), '');
  return root;
}

export function saveAdr(root: string, record: Adr, catalog = 'active', filename = `${record.id}-fixture.md`) {
  writeFileSync(join(root, catalog, filename), adrSource(record));
}
