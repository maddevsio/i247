import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { githubBodySchema, readGithubInput } from '../fixtures/input/github-request.js';
import { scenario } from '../fixtures/task-new-fixture.js';

it('creates and recovers task-new on a two-page inventory after an uncertain POST', () => {
  const s = scenario();
  const respond = s.gh.getMockImplementation()!;
  const body = 'x'.repeat(16_000);
  const inventory = Array.from({ length: 177 }, (_, index) => ({
    number: index + 100,
    title: `Unrelated issue ${index}`,
    body,
    html_url: `https://github.com/maddevsio/i247/issues/${index + 100}`,
  }));
  const title = 'New task "quoted" \\(literal)';
  const filter = `.[] | select(.title == ${JSON.stringify(title)}) | {number, title, body, html_url}`;
  let pages = 0;
  let posts = 0;
  const started = performance.now();
  s.gh.mockImplementation((command, args, options) => {
    if (args!.includes('--paginate')) {
      const jq = args![args!.indexOf('--jq') + 1];
      // The subprocess emits the jq result for each fetched page.
      const output = [inventory.slice(0, 100), inventory.slice(100)].map(page => {
        pages++;
        const rows = jq === '.[]' ? page : page.filter(issue => issue.title === title);
        return rows.map(issue => JSON.stringify(issue)).join('\n');
      }).join('\n');
      if (Buffer.byteLength(output) > 1024 * 1024) {
        console.info(`task-new fixture overflow after ${pages} listing requests and ${(performance.now() - started).toFixed(1)} ms`);
        throw new Error('spawnSync gh ENOBUFS');
      }
      expect(jq).toBe(filter);
      return output;
    }
    const result = respond(command, args, options);
    if (args!.includes('POST') && args!.includes('repos/maddevsio/i247/issues')) {
      posts++;
      const posted = readGithubInput(options, githubBodySchema);
      inventory[176] = { number: 90, title, body: posted.body, html_url: 'https://github.com/maddevsio/i247/issues/90' };
      throw new Error('connection lost after POST');
    }
    if (args!.includes('PATCH')) {
      inventory[176].body = readGithubInput(options, githubBodySchema).body;
    }
    return result;
  });

  expect(Buffer.byteLength(JSON.stringify(inventory))).toBeGreaterThan(2_700_000);
  expect(() => s.own({ title })).toThrow('connection lost after POST');
  const recoveredAt = performance.now();
  s.own({ title });
  const retriedAt = performance.now();
  s.own({ title });
  expect(s.output.map(line => JSON.parse(line) as unknown)).toMatchObject([{ issue: 90 }, { issue: 90 }]);
  expect(posts).toBe(1);
  expect(pages).toBe(6);
  console.info(`task-new fixture: 2 listing requests per attempt, ${pages} total; uncertain POST ${(recoveredAt - started).toFixed(1)} ms, recovery ${(retriedAt - recoveredAt).toFixed(1)} ms, exact retry ${(performance.now() - retriedAt).toFixed(1)} ms`);
});
