import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { githubNativeParallelReads } from './github-native.js';
const path = z.string().regex(/^repos\/[\w.-]+\/[\w.-]+\/(?:git\/matching-refs\/i247\/merge-result\/|commits\/[a-f0-9]{40}|actions\/runs\/[1-9][0-9]*\/attempts\/[1-9][0-9]*\/jobs\?per_page=100)$/);
const paths = z.tuple([path, path, path]).parse(JSON.parse(readFileSync(0, 'utf8')));
process.stdout.write(JSON.stringify(await githubNativeParallelReads(paths)));
