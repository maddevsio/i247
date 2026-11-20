import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { commandRegistrations } from '../../src/commands/registry.js';
import { registerCommand, registeredCommands } from '../../src/commands/registration.js';

it('discovers a new verb using only its own directory entry in a packaged CLI', () => {
  const directory = temporaryDirectory('new-verb-');
  try {
    fs.cpSync('dist', join(directory.path, 'dist'), { recursive: true });
    fs.symlinkSync(join(process.cwd(), 'node_modules'), join(directory.path, 'node_modules'), 'dir');
    fs.writeFileSync(join(directory.path, 'package.json'), '{"type":"module"}');
    const own = join(directory.path, 'dist/commands/fixture-verb');
    fs.mkdirSync(own);
    fs.writeFileSync(join(own, 'entry.js'), `import { registerCommand } from '../registration.js';
import { z } from 'zod';
registerCommand({name:'fixture-verb',inputs:'--greeting text [--enthusiastic]',description:'Fixture command',permission:null,order:999,fields:{enthusiastic:z.boolean().optional()},
load: async () => context => context.output({greeting:context.values.enthusiastic ? context.values.greeting.toUpperCase() : context.values.greeting},()=>context.values.greeting+'\\n')});`);
    const invoke = (...args: string[]) => spawnSync(process.execPath, [join(directory.path, 'dist/main.js'), '--quiet', 'fixture-verb', ...args], { encoding: 'utf8', timeout: 10000 });
    const help = invoke('--help');
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain('--greeting value');
    expect(JSON.parse(invoke('--schema').stdout)).toHaveProperty('input.required', expect.arrayContaining(['greeting']));
    const result = invoke('--greeting', 'hello', '--format', 'json');
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ greeting: 'hello' });
    expect(JSON.parse(invoke('--greeting', 'hello', '--enthusiastic', '--format', 'json').stdout)).toEqual({ greeting: 'HELLO' });
    expect(invoke('--input', '-').status).toBe(2);
    expect(fs.readFileSync(join(own, 'entry.js'), 'utf8')).toContain('fixture-verb');
  } finally { directory.remove(); }
}, 30000);

it('refuses duplicate registrations', () => {
  expect(() => registerCommand(commandRegistrations[0])).toThrow('Duplicate command: adr');
});

it('orders equal-priority registrations by name', () => {
  registerCommand({ ...commandRegistrations[0], name: 'aaa-fixture' });
  expect(registeredCommands()[0].name).toBe('aaa-fixture');
});
