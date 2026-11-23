export const millisecondsPerSecond = 1_000;
export const secondsPerMinute = 60;
export const minutesPerHour = 60;
export const millisecondsPerMinute = millisecondsPerSecond * secondsPerMinute;
export const millisecondsPerHour = millisecondsPerMinute * minutesPerHour;
const hoursPerDay = 24;
export const millisecondsPerDay = millisecondsPerHour * hoursPerDay;
export const maxFourDigitEpochSeconds = 253_402_300_799;

const isoClockStart = 11;
const isoClockEnd = 16;

export function isoMinute(timestamp: string): string {
  return timestamp.slice(0, isoClockEnd);
}

export function isoHourMinute(timestamp: string): string {
  return timestamp.slice(isoClockStart, isoClockEnd);
}
