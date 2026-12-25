import { config, directory, execute } from '../capacity-command-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, vi } from 'vitest';
import { quote } from '../../../src/onboarding/process.js';
import { runCli } from '../../../src/cli/cli.js';
import * as transport from '../../../src/ade/t3/read-transport.js';
import * as session from '../../../src/ade/t3/read-session.js';
import * as rpc from '../../../src/ade/t3/orchestration-rpc.js';

let path: string;
beforeEach(() => {
  for (const marker of ['T3CODE_THREAD_ID', 'TERM_PROGRAM', 'ORCA_TERMINAL_HANDLE', 'ORCA_AGENT_SESSION_ID', 'ORCA_CLI_COMMAND']) {
    vi.stubEnv(marker, undefined);
  }
  vi.stubEnv('XDG_CONFIG_HOME', directory);
  vi.stubEnv('PATH', directory);
  delete config.capacitySource;
  delete config.githubReadiness;
  path = join(directory, 'capacity.yaml');
});

export async function cli(args: string[], format = 'text') {
  writeFileSync(path, JSON.stringify(config));
  const output: string[] = [];
  const before = process.exitCode;
  try {
    await runCli([...args, '--config', path, '--format', format], value => output.push(value));
    return output.join('');
  } finally {
    process.exitCode = before;
  }
}

export function t3() {
  vi.spyOn(transport, 'discoverT3Reader').mockResolvedValue({
    home: directory, origin: new URL('http://127.0.0.1:12345'),
    descriptor: { environmentId: 'controlled-environment', serverVersion: '0.1.17', orchestrationProtocolVersion: 2 },
  });
  vi.spyOn(session, 'withT3Session').mockImplementation((_home, run) => run('controlled'));
  return vi.spyOn(rpc, 't3OrchestrationRequest');
}

export function orca(models: string[] = [], result: object = { rateLimits: {} }, runtimeId?: string) {
  vi.stubEnv('PATH', directory);
  const accountCli = join(directory, 'orca-ide');
  const response = JSON.stringify({ ok: true, result, ...(runtimeId && { _meta: { runtimeId } }) });
  const responses = {
    status: { ok: true, result: { runtime: { state: 'ready', reachable: true, runtimeId: 'controlled-orca' } } },
    terminal: { ok: true, result: { terminal: { handle: 'verified-orca-terminal', connected: true, executionHostId: 'local' } } },
    agent: { ok: true, result: { agent: 'codex', origin: 'cli', models: models.map(id => ({ id })) } },
  };
  const lines = [
    ["account list --json", response],
    ["status --environment local --json", JSON.stringify(responses.status)],
    ["terminal show --terminal verified-orca-terminal --environment local --json", JSON.stringify(responses.terminal)],
    ["agent models --agent codex --environment local --json", JSON.stringify(responses.agent)],
  ].map(([args, reply]) => `  ${quote(args)}) printf '%s\\n' ${quote(reply)} ;;`);
  writeFileSync(accountCli, ['#!/bin/sh', 'case "$*" in', ...lines, '  *) exit 2 ;;', 'esac', ''].join('\n'), { mode: 0o700 });
  execute.mockImplementation((_command, args) => {
    const stdout = JSON.stringify(responses[args?.[0] as keyof typeof responses] ?? null);
    return { status: 0, stdout, stderr: '', pid: 1, output: [], signal: null };
  });
}

export const sense = ['sense', '--sensor', 'capacity'];

export function configureCapacityRoles(profile: string) {
  for (const role of Object.values(config.roles)) {
    role.profile = profile;
    delete role.candidates;
  }
}
