import { expect, it } from 'vitest';
import * as files from 'node:fs';
import { scenario, source } from '../fixtures/task-new-fixture.js';
import { githubBodySchema, readGithubInput } from '../fixtures/input/github-request.js';

it.each(['#2', '#3'])('refuses authored provenance on creation with --found-in %s before any observation or write', reference => {
  const s = scenario();
  files.writeFileSync(s.input, source.replace('Create bounded tasks.', 'Found in: #2\nCreate bounded tasks.'));
  for (const flags of [[], ['--dry-run']]) expect(() => s.run(['--found-in', reference, ...flags])).toThrow('Input line "Found in: #2": the tool writes');
  expect(s.gh).not.toHaveBeenCalled();
  expect(s.output).toEqual([]);
});

it.each(['```text\nFound in: #3\n```', '    Found in: #3', '~~~text\nFound in: #3\n~~~', 'Example:\nFound in: #3'])('writes one creation provenance line while preserving example %s', async example => {
  const s = scenario();
  files.writeFileSync(s.input, source.replace('Create bounded tasks.', example + '\nCreate bounded tasks.'));
  await s.run(['--found-in', '#2']);
  const post = s.gh.mock.calls.find(call => call[1]!.includes('POST') && !call[1]!.includes('graphql'))!;
  const body = readGithubInput(post[2], githubBodySchema).body;
  expect(body.match(/^Found in: #2$/gm)).toHaveLength(1);
  expect(body).toContain('Found in: #2\n\n' + example);
});

it('allows a legacy authored provenance without generated metadata', () => {
  const s = scenario();
  s.own({ text: source.replace('Create bounded tasks.', 'Found in: #2\nCreate bounded tasks.'), 'dry-run': true });
  expect(githubBodySchema.parse(JSON.parse(s.output[0])).body.match(/^Found in:/gm)).toHaveLength(1);
});

