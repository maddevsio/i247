import { runtimeRoot, updateRuntime } from './harness-runtime.js';
try {
  updateRuntime(process.argv[2], runtimeRoot(), process.argv[3], process.argv[4]);
} catch (error) {
  process.stderr.write(`Runtime refused: ${String(error).replace(/[\r\n]+/g, ' ')}\n`);
  process.exitCode = 2;
}
