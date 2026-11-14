import { runCli } from '../../src/cli/cli.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { githubHandoverDriver } from '../../src/bootstrap/handover-github.js';
import { latestHandovers, recordHandover, type HandoverRecord } from '../../src/bootstrap/handover-records.js';
import * as process from '../../src/github/github-process.js';
import * as observation from '../../src/pr/pr-observation.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

it('supports a fake store and retains the latest record for every role', () => {
  const records: HandoverRecord[] = [];
  const driver = { read: () => records, append: (record: HandoverRecord) => { records.push(record); } };
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
  try {
    recordHandover(driver, 'supervisor', 'old', 'Facts; questions; next triggers');
    recordHandover(driver, 'reviewer', 'review', 'Review in flight');
    const result = recordHandover(driver, 'supervisor', 'new', 'Updated decisions');
    expect(result.record.recordedAt).toBe('2026-11-14T12:00:00.000Z');
    expect(latestHandovers(driver).map(record => record.session)).toEqual(['new', 'review']);
    expect(() => recordHandover(driver, ' ', 'session', 'text')).toThrow();
    expect(records).toHaveLength(3);
  } finally { vi.useRealTimers(); }
});

it('round trips visible GitHub comments and reads them from a fresh driver', () => {
  const comments = [{ body: 'An ordinary issue comment' }];
  const write = vi.spyOn(process, 'githubExec').mockImplementation((_command, _args, options) => {
    comments.push(JSON.parse(String(options.input))); return '{}';
  });
  vi.spyOn(observation, 'githubPages').mockImplementation((_endpoint, schema) => comments.map(comment => schema.parse(comment)));
  const driver = githubHandoverDriver('org/project', 12);
  recordHandover(driver, 'implementer', 'session', 'Facts\nOpen questions\nNext triggers');
  expect(write.mock.calls[0].slice(0, 2)).toEqual(['gh', ['api', 'repos/org/project/issues/12/comments', '--method', 'POST', '--input', '-']]);
  expect(latestHandovers(githubHandoverDriver('org/project', 12))[0].text).toContain('Next triggers');
  write.mockImplementation(() => { throw new Error('write failed'); });
  expect(() => recordHandover(driver, 'implementer', 'session', 'retry explicitly')).toThrow('write failed');
});

it('routes read and record for every configured role with trusted startup identity', () => {
  const temp = temporaryDirectory('handover-record-');
  const config = configuration(); config.projects.example.handover = { driver: 'github', issue: 12 };
  const path = temp.path + '/config.yaml';
  const comments: { body: string }[] = [];
  vi.spyOn(process, 'githubExec').mockImplementation((_command, _args, options) => { comments.push(JSON.parse(String(options.input))); return '{}'; });
  vi.spyOn(observation, 'githubPages').mockImplementation((endpoint, schema) => endpoint.includes('/comments') ? comments.map(comment => schema.parse(comment)) : []);
  const write = vi.fn();
  const args = ['--config', path, '--project', 'example', '--role', 'implementer', '--session', 'worker'];
  try {
    writeFileSync(path, stringify(config));
    runCli(['handover', 'record', ...args, '--text', 'Key facts; decisions; observations; questions; triggers', '--format', 'json'], write);
    expect(JSON.parse(write.mock.calls[0][0]).record.session).toBe('worker');
    runCli(['handover', 'read', ...args], write);
    expect(write.mock.calls[1][0]).toContain('Key facts; decisions');
    runCli(['handover', ...args, '--format', 'json'], write);
    expect(JSON.parse(write.mock.calls[2][0]).records).toHaveLength(1);
    runCli(['handover', 'record', ...args, '--text', 'replacement'], write);
    expect(write.mock.calls[3][0]).toContain('handover recorded');
    expect(() => runCli(['handover', 'record', ...args], write)).toThrow('requires configured');
    expect(() => runCli(['handover', 'read', ...args, '--text', 'invalid'], write)).toThrow('--text requires');
    expect(() => runCli(['handover', 'unknown', ...args], write)).toThrow();
    expect(() => runCli(['handover', 'read', ...args, '--role', 'unknown'], write)).toThrow('configured role');
    delete config.projects.example.handover; writeFileSync(path, stringify(config));
    expect(() => runCli(['handover', 'record', ...args, '--text', 'missing store'], write)).toThrow('configured handover');
    delete config.projects.example.githubReadiness; writeFileSync(path, stringify(config));
    expect(() => runCli(['handover', ...args], write)).toThrow('GitHub readiness');
  } finally { temp.remove(); }
});
