import { runtimeRoot, updateRuntime } from './harness-runtime.ts';

const { I247_UPDATE_CONFIG, I247_UPDATE_RUNTIME, I247_UPDATE_REF } = process.env;
updateRuntime('harness-update', I247_UPDATE_RUNTIME || runtimeRoot(), I247_UPDATE_CONFIG!, I247_UPDATE_REF!);
