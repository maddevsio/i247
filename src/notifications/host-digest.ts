/** Automatic prose includes configured host threshold crossings, never raw utilisation counters. */
export function hostDigest(actNow: boolean | null, language: string) {
  if (actNow !== true) return '';
  return language.startsWith('ru')
    ? 'Хост\nПревышен настроенный порог; проверьте статус перед вмешательством.'
    : 'Host\nConfigured threshold crossed; inspect status before intervention.';
}
