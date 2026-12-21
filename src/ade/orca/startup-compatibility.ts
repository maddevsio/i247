// Both startup blocks run directly on the selected Orca Desktop host.
export const compatibilityAdvisory = String.raw`function adviseCompatibility(version) {
  const baseline = '1.4.312';
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return;
  const reported = version.split('.').map(Number);
  const difference = baseline.split('.').map((part, index) => reported[index] - Number(part))
    .find(delta => delta !== 0);
  if (difference < 0) {
    console.warn('Warning: Orca Desktop ' + version + ' is below the compatibility baseline of '
      + baseline + '. Continuing with runtime checks.');
  }
}`;
