import { millisecondsPerSecond } from '../../src/model/time-units.js';
import type { Reporter, TestModule, TestCase, TestSpecification, TestRunEndReason } from 'vitest/node';
import { CheckOutput } from './check-output.ts';

const reporterHeartbeatMs = 15_000;

/** Additional reporter: no scheduling, selection or test execution changes. */
// Vitest constructs the default export; a function constructor may return a reporter object.
export default function TestProgress(): Reporter {
  const state = new ProgressState();
  return {
    onTestRunStart: specifications => state.start(specifications),
    onTestModuleQueued: module => state.queued(module),
    onTestCaseResult: test => state.result(test),
    onTestModuleEnd: module => state.end(module),
    onTestRunEnd: (_modules, _errors, reason) => state.complete(reason),
  };
}

class ProgressState {
  private output = new CheckOutput();
  private started = Date.now();
  private total = 0;
  private passed = 0;
  private failed = 0;
  private running = new Map<string, number>();
  private files: { file: string; state: string; duration_ms: number }[] = [];
  private timer?: ReturnType<typeof setInterval>;
  private finished = false;
  private interrupted = (signal: NodeJS.Signals) => {
    void this.finish('interrupted');
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };

  start(specifications: readonly TestSpecification[]) {
    this.total = specifications.length;
    this.timer = setInterval(() => this.emit('heartbeat'), reporterHeartbeatMs);
    this.timer.unref();
    process.once('SIGINT', this.interrupted);
    process.once('SIGTERM', this.interrupted);
    this.emit('started');
  }

  queued(module: TestModule) {
    this.running.set(module.relativeModuleId, Date.now());
  }

  result(test: TestCase) {
    const state = test.result().state;
    if (state === 'passed') this.passed++;
    if (state === 'failed') this.failed++;
  }

  end(module: TestModule) {
    if (this.finished) return;
    this.running.delete(module.relativeModuleId);
    this.files.push({ file: module.relativeModuleId, state: module.state(), duration_ms: module.diagnostic().duration });
    this.emit(`${module.state()} ${module.relativeModuleId}`);
  }

  complete(reason: TestRunEndReason) {
    return this.finish(reason);
  }

  private finish(reason: string) {
    if (this.finished) return;
    this.finished = true;
    clearInterval(this.timer);
    process.removeListener('SIGINT', this.interrupted);
    process.removeListener('SIGTERM', this.interrupted);
    this.emit(reason, true);
  }

  private emit(event: string, final = false) {
    if (!final && this.finished) return;
    const elapsed = Math.floor((Date.now() - this.started) / millisecondsPerSecond);
    const active = [...this.running].map(([file, start]) => `${file} (${Math.floor((Date.now() - start) / millisecondsPerSecond)}s)`).join(', ');
    const line = `files ${this.files.length}/${this.total}, tests ${this.passed} passed, ${this.failed} failed, ${elapsed}s elapsed · ${event} · running: ${active || 'none'}`;
    process.stdout.write(`${line}\n`);
    void this.output.publish(line, this.files, final);
  }
}
