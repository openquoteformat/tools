// Hygiene of what is published: no personal path, no name of an AI tool, no term of a list given by the project (`--forbidden file`, one term per line).
import fs from 'node:fs';
import os from 'node:os';

// The words are assembled from pieces: this file must not hold the very text that it looks for.
const U = 'Us' + 'ers', TOOLS = [['cla', 'ude'], ['anthr', 'opic'], ['chat', 'gpt'], ['open', 'ai'], ['co', 'pilot'], ['co', 'dex']].map((x) => x.join('')).join('|');
/** Patterns that never belong in a published file. */
const BUILT_IN = [
  [new RegExp(`/${U}/[^\\s/"'<>]+`), 'a personal path (macOS)'], [/\/home\/[^\s/"'<>]+/, 'a personal path (Linux)'], [new RegExp(`[A-Za-z]:\\\\${U}\\\\[^\\s\\\\"'<>]+`), 'a personal path (Windows)'],
  [/\/(?:private\/)?(?:var\/folders|tmp)\/[^\s"'<>]+/, 'a temporary path'], [new RegExp(`\\b(?:${TOOLS})\\b`, 'i'), 'the name of an AI tool'],
];

/** The terms of a list file: one per line, blank lines and `#` lines ignored, compared without regard to case. */
export function readTerms(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

/**
 * What a text holds that must not be published. The home folder and the current folder of this machine are searched too.
 * @param {string} text
 * @param {string[]} [terms] more words to refuse
 * @returns {{ term: string, why: string }[]}
 */
export function forbiddenIn(text, terms = []) {
  const found = [], seen = new Set(), add = (term, why) => { if (!seen.has(term + why)) { seen.add(term + why); found.push({ term, why }); } };
  for (const [re, why] of BUILT_IN) { const m = text.match(re); if (m) add(m[0], why); }
  for (const p of [os.homedir(), process.cwd()]) if (p && p.length > 4 && p !== '/' && text.includes(p)) add(p, 'a path of this machine');
  const low = text.toLowerCase();
  for (const t of terms) if (low.includes(t.toLowerCase())) add(t, 'a forbidden term');
  return found;
}
