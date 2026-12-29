import { expect, it, vi } from 'vitest';
import * as crypto from 'node:crypto';
import * as commands from '../../tools/hol/process.ts';
import * as verdict from '../../tools/hol/verdict.ts';
import { writeFileSync } from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { scan } from '../../tools/hol/runtime.ts';

vi.mock('node:crypto', { spy: true });
vi.mock('../../tools/hol/process.ts', { spy: true });
vi.mock('../../tools/hol/verdict.ts', { spy: true });

it('checks every wheel and dependency lock and runs upstream without host credentials', () => {
  const directory = temporaryDirectory('hol-runtime-');
  const successful = vi.mocked(commands.successful);
  const execute = vi.mocked(commands.execute);
  const report = vi.mocked(verdict.readReport);
  const hash = crypto.createHash('sha256');
  vi.spyOn(hash, 'update').mockReturnValue(hash);
  const digest = vi.spyOn(hash, 'digest');
  vi.mocked(crypto.createHash).mockReturnValue(hash);
  try {
    const inputs = (score: number, status: number) => {
      digest.mockReturnValueOnce('8624edaefb1d9d6f4c8b19cc8fd35ed641df836375320bb379ffc240555d6b15')
        .mockReturnValueOnce('3175249e7820532c65f002374e67a7f709810672824ec64e5b63e754f41009a4')
        .mockReturnValueOnce('aedee82a75d284ab35cda147b20217750470faebdc38ef26fa1ef2768d4ea5ed');
      execute.mockReturnValueOnce({ status, output: Buffer.alloc(0) });
      report.mockReturnValueOnce({ score, counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, locations: [] });
    };
    successful.mockImplementation((_command, args) => {
      if (args.includes('-o')) writeFileSync(args[args.indexOf('-o') + 1], '');
      if (args.includes('download')) {
        const [name, version] = args.at(-1)!.split('==');
        writeFileSync(`${directory.path}/${name}-${version}-py3-none-any.whl`, '');
      }
      return Buffer.alloc(0);
    });
    const run = () => scan(directory.path, '/snapshot', new Set(), '/bin');
    digest.mockReturnValueOnce('wrong');
    expect(run).toThrow('dependency digest mismatch');
    inputs(100, 0);
    expect(run().score).toBe(100);
    expect(execute.mock.calls[0]).toMatchObject([
      `${directory.path}/venv/bin/python`, ['-I', '-m', 'codex_plugin_scanner.action_runner'],
      { env: expect.objectContaining({ ONLINE: 'false', MIN_SCORE: '75', REPORT_TO_HOL: 'false' }) as unknown },
    ]);
    expect(execute.mock.calls[0][2].env).not.toHaveProperty('GH_TOKEN');
    inputs(70, 1);
    expect(run().score).toBe(70);
    inputs(80, 1);
    expect(run).toThrow('scanner failed');
    inputs(100, 2);
    expect(run).toThrow('scanner failed');
  } finally { vi.restoreAllMocks(); directory.remove(); }
});
