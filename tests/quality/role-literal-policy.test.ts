import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import * as literalPolicy from '../../src/quality/role-literal-policy.js';
import * as organisation from '../../src/quality/organisation.js';

function sourceFixture(files: Record<string, string>) {
  const directory = temporaryDirectory('role-policy-');
  for (const name of ['src', 'tests']) fs.mkdirSync(path.join(directory.path, name));
  fs.writeFileSync(path.join(directory.path, '.organisation.json'), JSON.stringify({ entryPoints: ['main.ts', 'main.js'], maxFilesPerDirectory: 64 }));
  for (const [name, content] of Object.entries(files)) {
    const destination = path.join(directory.path, 'src', name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, content);
  }
  return directory;
}

const invalidSources = `['supervisor']['includes'](actor.role)
let selected; ({role: selected} = actor); selected === 'supervisor'
const allowed = ['supervisor']; allowed.includes(actor.role)
const {role: selected} = actor; selected === 'supervisor'
const selected = actor.role; selected === 'supervisor'
const first = actor['role']; const second = first; 'acceptor' === second
let selected; selected = (actor.role as string); selected === 'coordinator'
actor.role === ('reviewer')
actor['role'] === 'supervisor'
actor[\`roleId\`] === 'reviewer'
(actor.role as string) === 'supervisor'
(<string>actor.role) === 'implementer'
actor.role! === 'acceptor'
(roleId satisfies string) === 'coordinator'
(actor['role' as const] as string) === ('reviewer' as const)
role === 'supervisor'
'coordinator' !== actor.role
values.role == 'implementer'
'reviewer' != targetRole
['acceptor', 'reviewer'].includes((roleId))
switch (actor.role) { case 'supervisor': break; default: break; }
const display = {owner: 'supervisor'}
const display = {[field]: 'supervisor'}
const unused = 'reviewer'
const arbitrary = \`supervisor\`
type Id = 'implementer'`.split('\n');

it.each(invalidSources)('rejects every shipped role literal through the organisation gate: %s', expression => {
  const directory = sourceFixture({ 'main.ts': expression });
  try {
    expect(() => organisation.runOrganisationCheck(directory.path)).toThrow('Role-name literal: src/main.ts:1');
  } finally { directory.remove(); }
});

it('allows configured roles, capabilities, longer prose, comments, schemas and examples', () => {
  const files = {
    'main.ts': `role === config.topology.coordinator; role.permissions.includes('work.submit'); const prose = 'Ask the supervisor'; const sentence = \`Ask \${role}\`; // 'supervisor'`,
    'config/config.ts': `const roles = ['supervisor', 'coordinator'];`,
    'examples/fixture.ts': `const roles = ['implementer', 'reviewer', 'acceptor'];`,
    'asset.txt': 'supervisor',
  };
  const directory = sourceFixture(files);
  try {
    expect(literalPolicy.roleLiteralErrors(directory.path, Object.keys(files))).toEqual([]);
  } finally { directory.remove(); }
});

it('allows only the explicit JSON audience fields rendered through configured briefing roles', () => {
  const files = {
    'bootstrap/communication-audiences.json': '{"coordination":"coordinator","supervision":"supervisor"}',
    'bootstrap/communication-rules.json': '[{"appliesTo":"coordinator","text":"Assign a decision role"}]',
  };
  const directory = sourceFixture(files);
  try {
    expect(literalPolicy.roleLiteralErrors(directory.path, Object.keys(files))).toEqual([]);
    fs.writeFileSync(path.join(directory.path, 'src/bootstrap/communication-audiences.json'), '{"authority":"supervisor","reviewer":false}');
    expect(literalPolicy.roleLiteralErrors(directory.path, Object.keys(files))).toHaveLength(2);
  } finally { directory.remove(); }
});

it.each([['main.js', "const allowed = ['reviewer'];"], ['data.json', '{"allowed":["supervisor"]}'], ['view.tsx', "const view = <div title='supervisor'/>;"]])('checks role literals in %s as well as TypeScript', (name, content) => {
  const directory = sourceFixture({ [name]: content });
  try {
    expect(literalPolicy.roleLiteralErrors(directory.path, [name])).toEqual([`Role-name literal: src/${name}:1`]);
  } finally { directory.remove(); }
});

it('fails the organisation gate when a source has invalid syntax', () => {
  const directory = sourceFixture({ 'main.ts': 'const broken = ;' });
  try {
    expect(() => organisation.runOrganisationCheck(directory.path)).toThrow('Cannot parse main.ts:');
  } finally { directory.remove(); }
});
