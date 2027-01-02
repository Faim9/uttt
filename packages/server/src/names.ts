/**
 * Names nobody can sign up with: clear slurs, and names that look like the site's staff. Kept short on
 * purpose: strict filters block innocent names, and players report the rest.
 */

/** Refused anywhere in a name; only words that don't turn up inside ordinary names belong here. */
const SLURS = ['nigger', 'nigga', 'faggot', 'tranny', 'hitler', 'paedophile', 'pedophile'];
/** Refused only as a word of their own: "Ignazio" and "therapist" are fine. */
const SLUR_WORDS = ['nazi', 'fag', 'kike', 'spic', 'coon', 'neger', 'kanake', 'rapist', 'cunt'];
const OFFICIAL_WORDS = ['admin', 'administrator', 'moderator', 'support', 'staff', 'official'];
/** Shown for guests, so nobody can take it. */
const ANONYMOUS = 'anonymous';

const LOOKALIKES: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' };
const letters = (text: string) =>
  text.toLowerCase().replace(/[013457]/g, (c) => LOOKALIKES[c] ?? c);

/** Matches the word with any of its letters drawn out ("aaadmin"). */
const drawnOut = (word: string) =>
  word.replace(/(.)\1*/g, (run, c: string) => `${c}{${run.length},}`);
const SLUR = new RegExp(SLURS.map(drawnOut).join('|'));
const WORD = new RegExp(
  `^(${[...SLUR_WORDS, ...OFFICIAL_WORDS, ANONYMOUS].map(drawnOut).join('|')})s?$`,
);

/** Whether a new account may have this name. */
export function isNameAllowed(name: string): boolean {
  if (SLUR.test(letters(name.replace(/[_-]/g, '')))) return false;
  // The site's own name is only a prefix here: "UTTT_admin" is refused, "uttt_fan" is fine.
  const words = name
    .replace(/uttt/i, '_')
    .split(/[_-]+|(?<=[a-z])(?=[A-Z])/)
    .map((word) => word.replace(/^\d+|\d+$/g, ''))
    .filter(Boolean);
  return words.length > 0 && !words.some((word) => WORD.test(letters(word)));
}
