/**
 * Picks a text-to-speech language for the app language from the voices the phone has.
 * Turkmen voices are rare, so Turkish (closest, same Latin script) is the fallback.
 * Returns undefined when nothing suitable exists — better silent than unintelligible.
 */
export function pickVoiceLanguage(lang: 'tk' | 'ru', voices: { language: string }[]): string | undefined {
  const prefs = lang === 'tk' ? ['tk', 'tr'] : ['ru'];
  for (const p of prefs) {
    const v = voices.find((x) => x.language.toLowerCase().replace('_', '-').split('-')[0] === p);
    if (v) return v.language;
  }
  return undefined;
}

/** Which coaching line to say after `count` compressions (110/min): a swap reminder about every 2 minutes. */
export function coachingCue(count: number): 'keep' | 'swap' | undefined {
  if (count <= 0) return undefined;
  if (count % 220 === 0) return 'swap';
  if (count % 30 === 0) return 'keep';
  return undefined;
}
