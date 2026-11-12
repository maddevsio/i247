import { spawnSync, type SpawnOptions, type SpawnSyncOptions } from 'node:child_process';
import { installDependencies } from './install-dependencies.ts';

// The group exists before any lock or npm child: there is no PID-registration gap.
let ownGroup = true;
try { process.kill(-process.pid, 0); }
catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  ownGroup = false;
}
if (ownGroup) process.exitCode = installDependencies(process.argv[2], -process.pid);
else {
  // Node's sync implementation accepts detached through its shared spawn normalizer.
  const options: SpawnSyncOptions & Pick<SpawnOptions, 'detached'> = { detached: true, stdio: 'inherit' };
  const child = spawnSync(process.execPath, [...process.execArgv, process.argv[1], process.argv[2]], options);
  process.exitCode = child.status ?? 1;
}
