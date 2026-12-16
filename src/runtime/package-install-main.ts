import { join, resolve } from 'node:path';
import { updatePackage } from './package-runtime.js';
import { runtimeRoot } from './activation.js';

const [, , artifact, sha, digest, version, runtime, config, format] = process.argv;
const root = runtime ? resolve(runtime) : runtimeRoot();
const result = updatePackage(root, config || undefined, { artifact, sha, digest, version }, console.error);
if (format === 'manual') console.log(`Launcher: ${join(root, 'bin/i247')}`);
else console.log(JSON.stringify(result));
