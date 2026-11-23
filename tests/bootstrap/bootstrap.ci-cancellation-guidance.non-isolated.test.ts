import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';

const staleCancellation = /unless hung|more than 10 minutes|supersedes the old run automatically/i;

it('never authorizes manual CI cancellation in the generated implementer briefing', () => {
  const source = startupContext(parseConfig(readTrackedConfig('i247.yaml')), 'implementer', 'i247');
  const { validation } = readStartupBriefing(source);
  if (!('ci' in validation)) throw new Error('Missing implementer CI guidance');
  const ci = validation.ci;
  for (const guidance of [ci, renderBriefing(source)]) {
    expect(guidance).toContain('Never cancel running PR checks by hand');
    expect(guidance).not.toMatch(staleCancellation);
  }
  expect(ci).toContain('Read the ci-status brief before an explicit retry');
});

it('keeps the owning worker documents on the same unconditional prohibition', () => {
  for (const path of ['docs/worker-protocol.md', 'docs/manual-ci.md']) {
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('Never cancel running PR checks by hand');
    expect(text).not.toMatch(staleCancellation);
  }
});
