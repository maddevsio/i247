import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import { stringify } from 'yaml';
import * as fixture from './fixture.js';
import { githubFixture } from './github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
export const githubCliState = {} as { f: ReturnType<typeof githubFixture>; dir: string; removeDirectory: () => void };


vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

beforeEach(() => { vi.mocked(execFileSync).mockReset(); githubCliState.f = githubFixture(); const temp = temporaryDirectory('github-cli-'); githubCliState.dir = temp.path; githubCliState.removeDirectory = temp.remove; fs.writeFileSync(join(githubCliState.dir, 'config.yaml'), stringify(fixture.configuration())); });

afterEach(() => { githubCliState.removeDirectory(); vi.unstubAllGlobals(); });

export const startup = () => ['--config', join(githubCliState.dir, 'config.yaml'), '--role', 'implementer', '--session', 'builder', '--project', 'example'];

export function request(value: unknown) { const path = join(githubCliState.dir, 'request.json'); fs.writeFileSync(path, JSON.stringify(value)); return path; }
