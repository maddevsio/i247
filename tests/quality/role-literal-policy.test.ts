import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as literalPolicy from '../../src/quality/role-literal-policy.js';
import * as organisation from '../../src/quality/organisation.js';

it.each([
  "const {role: selected} = actor; selected === 'supervisor'",
  "const selected = actor.role; selected === 'supervisor'",
  "const first = actor['role']; const second = first; 'acceptor' === second",
  "let selected; selected = (actor.role as string); selected === 'coordinator'",
  "actor.role === ('reviewer')",
  "actor['role'] === 'supervisor'", "actor[`roleId`] === 'reviewer'",
  "(actor.role as string) === 'supervisor'", "(<string>actor.role) === 'implementer'",
  "actor.role! === 'acceptor'", "(roleId satisfies string) === 'coordinator'",
  "(actor['role' as const] as string) === ('reviewer' as const)",
  "role === 'supervisor'", "'coordinator' !== actor.role", "values.role == 'implementer'",
  "'reviewer' != targetRole", "['acceptor', 'reviewer'].includes((roleId))",
  "switch (actor.role) { case 'supervisor': break; default: break; }",
  "switch (role) { default: break; case selected: break; case 'reviewer': break; }",
])('rejects literal role authority through the organisation gate: %s', expression => {
  const directory = temporaryDirectory('role-policy-');
  try {
    for (const name of ['src', 'tests']) fs.mkdirSync(path.join(directory.path, name));
    const files = { '.organisation.json': JSON.stringify({ entryPoints: ['main.ts'], maxFilesPerDirectory: 64 }), 'src/main.ts': expression };
    Object.entries(files).forEach(([name, content]) => fs.writeFileSync(path.join(directory.path, name), content));
    expect(() => organisation.runOrganisationCheck(directory.path)).toThrow('Role-name literal comparison: src/main.ts:1');
  } finally { directory.remove(); }
});

it('allows configured topology, capability checks, ordinary values and non-source assets', () => {
  const directory = temporaryDirectory('role-policy-valid-');
  try {
    fs.mkdirSync(path.join(directory.path, 'src'));
    fs.writeFileSync(path.join(directory.path, 'src/main.ts'), `
      role === config.topology.coordinator;
      role.permissions.includes('work.submit');
      purpose === 'reviewer';
      ['reviewer'].includes(purpose);
      ['custom'].includes(role);
      role === 'custom';
      role !== otherRole;
      switch (purpose) { case 'reviewer': break; }
      switch (role) { case configured: break; default: break; }
      const selected = purpose; selected === 'supervisor';
      const {purpose: other, extra} = actor; other === 'reviewer'; extra === 'supervisor';
      role.has('supervisor');
      actor['purpose'] === 'reviewer';
      actor[configured] === 'supervisor';
      (actor.role as string) === config.topology.coordinator;
    `);
    expect(literalPolicy.roleLiteralErrors(directory.path, ['main.ts', 'asset.json'])).toEqual([]);
  } finally { directory.remove(); }
});
