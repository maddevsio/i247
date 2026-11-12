import { spawnSync } from 'node:child_process';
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
  const child = spawnSync(process.execPath, [...process.execArgv, process.argv[1], process.argv[2]], {
    detached: true, stdio: 'inherit',
  });
  process.exitCode = child.status ?? 1;
}
