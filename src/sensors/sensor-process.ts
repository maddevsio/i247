import { execFile } from 'node:child_process';
import type { FactoryConfig } from '../config/config.js';
import { defaultSensorTimeoutMs } from '../config/sensor-config.js';

/** A process boundary lets the deadline interrupt synchronous GitHub and command readers too. */
export function sensorProcess(config: FactoryConfig, project: string, sensor: string): Promise<unknown> {
  const module = new URL('./sense.js', import.meta.url);
  const accounting = new URL('../github/github-accounting.js', import.meta.url);
  const script = `import { withGithubCommand } from ${JSON.stringify(accounting.href)}; import { sense } from ${JSON.stringify(module.href)}; let input=''; for await (const chunk of process.stdin) input+=chunk; const {config,project,sensor}=JSON.parse(input); await withGithubCommand(async()=>console.log(JSON.stringify((await sense(config,project,sensor)).sensors[0].data)));`;
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ['--input-type=module', '-e', script], {
      timeout: config.sensors?.[sensor]?.timeoutMs ?? defaultSensorTimeoutMs, maxBuffer: 1048576, encoding: 'utf8',
    }, (error, stdout, stderr) => {
      const counts = /github calls: .*/.exec(stderr)?.[0];
      if (counts) process.stderr.write(`sensor ${sensor}: ${counts}\n`);
      if (error) { reject(error); return; }
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
    child.stdin!.end(JSON.stringify({ config, project, sensor }));
  });
}
