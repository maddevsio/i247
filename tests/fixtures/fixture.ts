// Compatibility for existing consumers. New helpers belong in their owning module.
export { actors } from './actors.js';
export { configuration } from './configuration.js';
export { candidateSha, previousSha, nativeCiEvidence, legacyMergeChecks } from './ci-evidence.js';
export { fixtureConfigFile } from './config-file.js';
export { twoTargetConfigFile } from './config-examples.js';
export { scopedConfigFile } from './scoped-config.js';
