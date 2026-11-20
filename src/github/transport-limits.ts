import { bytesPerMebibyte } from '../model/byte-units.ts';

export const githubReadTimeoutMs = 30_000;
const githubRichResponseMebibytes = 16;
export const githubRichResponseByteLimit = githubRichResponseMebibytes * bytesPerMebibyte;
