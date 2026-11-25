import { afterEach, expect, it, vi } from 'vitest';
import * as runtime from '../../src/runtime/harness-runtime.js';
import { runCliRuntime } from '../../src/cli/cli-runtime.js';
import { cliInput } from '../../src/cli/cli-input.js';

afterEach(() => vi.restoreAllMocks());
it.each(['harness-install', 'harness-update', 'harness-rollback'])('%s keeps JSON stdout separate from runtime logs', command => {
  vi.spyOn(runtime, 'updateRuntime').mockImplementation((_action, _root, _config, _ref, _run, log) => {
    log!('Runtime verified');
    return false;
  });
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const output = vi.fn<(text: string) => void>();
  for (const format of ['text', 'json']) {
    runCliRuntime(cliInput([command, '--config', 'config.json', '--runtime', '/tmp/runtime', '--format', format], output));
  }
  expect(stdout).toHaveBeenCalledExactlyOnceWith('Runtime verified\n');
  expect(stderr).toHaveBeenCalledExactlyOnceWith('Runtime verified\n');
  expect(JSON.parse(output.mock.calls[0][0])).toEqual({ command, runtime: '/tmp/runtime', status: 'verified' });
});
it('uses the default runtime and ref and refuses failed activations without JSON success', () => {
  vi.spyOn(runtime, 'runtimeRoot').mockReturnValue('/tmp/default-runtime');
  vi.spyOn(runtime, 'updateRuntime').mockImplementation((_action, _root, _config, _ref, _run, log) => {
    log!('Staging runtime');
    throw new Error('activation failed');
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const output = vi.fn<(text: string) => void>();
  expect(() => runCliRuntime(cliInput(['harness-install', '--config', 'config.json', '--format', 'json'], output))).toThrow('activation failed');
  expect(runtime.updateRuntime).toHaveBeenCalledWith('harness-install', '/tmp/default-runtime', 'config.json', 'origin/main', undefined, expect.any(Function));
  expect(output).not.toHaveBeenCalled();
  expect(stderr).toHaveBeenCalledExactlyOnceWith('Staging runtime\n');
});
