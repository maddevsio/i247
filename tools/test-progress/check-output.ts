import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const checkWriteIntervalMs = 15_000;
const checkRequestTimeoutMs = 3_000;
const checkTitleLimit = 255;

/** Best-effort telemetry never changes the test verdict or retries external writes. */
export class CheckOutput {
  private controller = new AbortController();
  private checkId?: number;
  private lastWrite = -Infinity;
  private pending: Promise<void> = Promise.resolve();

  private env: NodeJS.ProcessEnv;
  private request: typeof fetch;

  constructor(env = process.env, request = fetch) {
    this.env = env;
    this.request = request;
  }

  publish(line: string, files: unknown[], final: boolean) {
    if (this.controller.signal.aborted) return;
    writeFileSync(join(this.env.RUNNER_TEMP!, 'test-progress.json'), JSON.stringify({ line, files, final }));
    if (final) {
      appendFileSync(this.env.TEST_PROGRESS_SUMMARY!, `\n## Test progress\n\n${line}\n`);
      this.controller.abort();
      return;
    }
    if (Date.now() - this.lastWrite < checkWriteIntervalMs) return this.pending;
    this.lastWrite = Date.now();
    this.pending = this.pending.then(() => this.update(line)).catch(() => {
      if (!this.controller.signal.aborted) process.stderr.write('Test progress: Checks API unavailable; local progress retained\n');
    });
    return this.pending;
  }

  private async update(line: string) {
    const root = `https://api.github.com/repos/${this.env.GITHUB_REPOSITORY}`;
    const headers = { Authorization: `Bearer ${this.env.GH_TOKEN}`, 'Content-Type': 'application/json',
      Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    const call = async (url: string, method = 'GET', body?: string) => {
      this.controller.signal.throwIfAborted();
      const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(checkRequestTimeoutMs)]);
      const response = await this.request(url, { method, headers, body, signal });
      if (!response.ok) throw new Error('Checks API unavailable');
      return response;
    };
    if (this.checkId === undefined) {
      const response = await call(`${root}/actions/runs/${this.env.GITHUB_RUN_ID}/attempts/${this.env.GITHUB_RUN_ATTEMPT}/jobs?per_page=100`);
      const data = await response.json() as { jobs: { name: string; check_run_url: string }[] };
      const job = data.jobs.find(job => job.name === this.env.GITHUB_JOB);
      if (!job) throw new Error('Current job unavailable');
      this.checkId = Number(job.check_run_url.split('/').at(-1));
    }
    this.lastWrite = Date.now();
    await call(`${root}/check-runs/${this.checkId}`, 'PATCH', JSON.stringify({ output: { title: line.slice(0, checkTitleLimit), summary: line } }));
  }
}
