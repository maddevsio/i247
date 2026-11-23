import { millisecondsPerMinute, minutesPerHour } from '../model/time-units.js';
/** Brief sensor durations use whole hours/minutes; JSON retains measured milliseconds. */
export function durationBrief(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / millisecondsPerMinute);
  const hours = Math.floor(minutes / minutesPerHour);
  return hours ? `${hours}h${minutes % minutesPerHour}m` : `${minutes}m`;
}
