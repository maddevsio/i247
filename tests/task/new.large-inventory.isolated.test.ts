import { expect, it } from 'vitest';
import { githubBodySchema, readGithubInput } from '../fixtures/input/github-request.js';
import { scenario } from '../fixtures/task-new-fixture.js';

it('does not adopt an unrelated exact title/body match after an uncertain issue POST', () => {
  const s = scenario();
  const respond = s.gh.getMockImplementation()!;
  const title = 'New task "quoted"';
  let posts = 0;
  let postedBody = '';
  s.gh.mockImplementation((command, args, options) => {
    if (args?.includes('--paginate')) throw new Error('A title lookup cannot prove issue creation');
    if (args?.includes('POST') && args.includes('repos/maddevsio/i247/issues')) {
      posts++;
      postedBody = readGithubInput(options, githubBodySchema).body;
      throw new Error('connection lost after POST');
    }
    if (args?.[1] === 'repos/maddevsio/i247/issues/91') {
      return JSON.stringify({ title, number: 91, body: postedBody, html_url: 'https://github.com/maddevsio/i247/issues/91' });
    }
    return respond(command, args, options);
  });
  expect(() => s.own({ title })).toThrow('connection lost after POST');
  expect(() => s.own({ title })).toThrow('Issue create outcome unknown');
  expect(posts).toBe(1);
  expect(postedBody).not.toContain('project-24-7:metadata');
  expect(s.output).toEqual([]);
});
