/** Brief sensor durations use whole hours/minutes; JSON retains measured milliseconds. */
export function durationBrief(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h${minutes % 60}m` : `${minutes}m`;
}
