import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { VerbRefusal } from '../model/verb-refusal.js';

const gitTimeout = 15_000;
const helperTimeout = 30_000;

export function deleteOwnedBranch(main: string, branch: string, sha: string) {
  const implementation = new URL('./cleanup-ref.js', import.meta.url);
  execFileSync(process.execPath, ['--input-type=module', '-e',
    'const {deleteDirectRef} = await import(process.argv[1]); await deleteDirectRef(...process.argv.slice(2));',
    implementation.href, main, branch, sha], { timeout: helperTimeout, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Old-OID comparison also accepts a symref to that OID. Inspect its type while Git holds the ref lock. */
export async function deleteDirectRef(main: string, branch: string, sha: string) {
  const child = spawn('git', ['-C', main, 'update-ref', '--stdin', '-z'], { timeout: gitTimeout, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise<number | null>(resolve => child.once('close', resolve));
  const lines = createInterface({ input: child.stdout });
  const replies = lines[Symbol.asyncIterator]();
  // Failed Git transactions may close stdin before Node flushes the last write.
  child.stdin.on('error', closeInput);
  child.on('error', closeInput);
  function closeInput() { lines.close(); }
  try {
    child.stdin.write(`option no-deref\0delete ${branch}\0${sha}\0prepare\0`);
    if ((await replies.next()).value !== 'prepare: ok') throw new VerbRefusal('Local branch changed or could not be locked; cleanup refused');
    const ref = execFileSync('git', ['-C', main, 'for-each-ref', '--format=%(refname)%09%(objectname)%09%(symref)', branch], {
      timeout: gitTimeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trimEnd();
    if (ref !== `${branch}\t${sha}`) throw new VerbRefusal('Bound local branch changed type or tip; cleanup refused');
    child.stdin.end('commit\0');
    if ((await replies.next()).value !== 'commit: ok' || await closed !== 0) throw new VerbRefusal('Local branch transaction did not confirm deletion; retry cleanup');
  } finally {
    // EOF on an uncommitted prepared transaction rolls it back and releases its lock.
    child.stdin.end();
    lines.close();
    await closed;
  }
}
