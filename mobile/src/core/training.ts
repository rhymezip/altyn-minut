/** Compressions per minute from the last tap timestamps (ms). Needs at least 3 taps. */
export function rateFromTaps(taps: number[]): number | null {
  if (taps.length < 3) return null;
  const recent = taps.slice(-7);
  const intervals = recent.slice(1).map((t, i) => t - recent[i]).filter((d) => d > 150 && d < 2000);
  if (intervals.length < 2) return null;
  const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  return Math.round(60_000 / avg);
}

/** Guideline target: 100–120 compressions per minute. */
export function compressionFeedback(rate: number): 'slow' | 'good' | 'fast' {
  if (rate < 100) return 'slow';
  if (rate > 120) return 'fast';
  return 'good';
}
