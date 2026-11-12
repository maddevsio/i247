import { afterAll } from 'vitest';
import { twoTargetConfigFile } from './fixture.js';


const targets = twoTargetConfigFile();

afterAll(() => targets.remove());

export const targetExample = targets.path;
