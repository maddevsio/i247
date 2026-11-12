import { installDependencies } from './install-dependencies.ts';

process.exitCode = installDependencies(process.argv[2]);
