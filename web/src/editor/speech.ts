import type { PatternNote } from './patterns';

export interface SpeechSyllable {
  beat: number;
  duration: number;
  text: string;
  join?: boolean;
  phonemes?: string;
  // Only legacy patterns without a piano roll embed pitches in their text.
  note?: number;
  velocity?: number;
  stress?: number;
  articulation?: number;
}

export function legacyNotes(syllables: SpeechSyllable[]): PatternNote[] {
  return syllables.map(({ beat, duration, note = 48, velocity = 106 }) => ({ beat, duration, note, velocity, channel: 0 }));
}

export const vowels = 'AA AE AH AO EH ER IH IY UH UW OW AY AW EY OY'.split(' ');
export const consonants = 'R L W Y M N NG H F V S Z SH ZH TH DH P B T D K G CH JH'.split(' ');
const phones = new Set([...vowels, ...consonants]);
const utf8 = new TextEncoder();

export function speechError(items: SpeechSyllable[], length: number): string | null {
  if (!Array.isArray(items) || items.length > 1024) return 'Use up to 1024 syllables per pattern.';
  let end = 0;
  for (const [i, s] of items.entries()) {
    const label = 'Syllable ' + (i + 1);
    if (!Number.isFinite(s.beat) || !Number.isFinite(s.duration) || s.beat < 0 || s.duration <= 0 ||
        s.beat < end - 1e-10 || s.beat + s.duration > length + 1e-10)
      return label + ' needs its own time within the pattern. Leave a gap for a rest.';
    end = s.beat + s.duration;
    if (!s.text?.trim() || utf8.encode(s.text).length > 128 || utf8.encode(s.phonemes ?? '').length > 128)
      return label + ' needs text and at most 128 bytes per field.';
    if (s.phonemes) {
      const tokens = s.phonemes.trim().toUpperCase().split(/\s+/);
      const unknown = tokens.find(token => !phones.has(token));
      if (unknown) return label + ' has an unknown phoneme “' + unknown + '”. Separate sounds with spaces.';
      if (!tokens[0] || tokens.length > 24) return label + ' needs 1–24 phonemes.';
    } else if (!/^[a-z' -]+$/i.test(s.text) || !/[a-z]/i.test(s.text)) {
      return label + ' needs phonemes for this spelling.';
    }
    const note = s.note ?? 48, velocity = s.velocity ?? 106;
    if (!Number.isInteger(note) || note < 0 || note > 127 || !Number.isInteger(velocity) || velocity < 1 || velocity > 127)
      return label + ' needs pitch 0–127 and velocity 1–127.';
    if ([s.stress ?? .65, s.articulation ?? .5].some(v => !Number.isFinite(v) || v < 0 || v > 1))
      return label + ' needs stress and articulation between 0 and 1.';
  }
  return null;
}

export function equalInterval(length: number, i: number, count: number) {
  const beat = length * i / count;
  return { beat, duration: length * (i + 1) / count - beat };
}

// Each group is one editable syllable. Keep contextual sounds on the split
// word, e.g. the s of Daisy is voiced, unlike an isolated s.
const english = new Map<string, { text: string; phonemes: string }[]>();
for (const entry of [
  'dai-sy D EY|Z IY', 'an-swer AE N|S ER', 'cra-zy K R EY|Z IY', 'styl-ish S T AY|L IH SH',
  'mar-riage M AE|R IH JH', 'car-riage K AE|R IH JH', 'af-ford AH|F AO R D', 'up-on AH|P AA N',
  'bi-cy-cle B AY|S IH|K AH L', 'cy-cle S AY|K AH L', 'ped-al P EH|D AH L', 'rid-ing R AY|D IH NG',
  'hel-lo H AH|L OW', 'good-bye G UH D|B AY', 'morn-ing M AO R|N IH NG', 'eve-ning IY V|N IH NG',
  'sing-ing S IH NG|IH NG', 'sing-er S IH NG|ER', 'voic-es V OY|S IH Z', 'mu-sic M Y UW|Z IH K',
  'har-mo-ny H AA R|M AH|N IY', 'mel-o-dy M EH|L AH|D IY', 'rhyth-m R IH|DH AH M',
  'com-pu-ter K AH M|P Y UW|T ER', 'ro-bot R OW|B AA T', 'peo-ple P IY|P AH L',
  'ba-by B EY|B IY', 'dar-ling D AA R|L IH NG', 'hon-ey H AH|N IY', 'hap-py H AE|P IY',
  'beau-ti-ful B Y UW|T AH|F AH L', 'al-ways AO L|W EY Z', 'nev-er N EH|V ER', 'ev-er EH|V ER',
  'to-day T AH|D EY', 'to-night T AH|N AY T', 'to-geth-er T AH|G EH|DH ER', 'a-gain AH|G EH N',
  'lit-tle L IH|T AH L', 'twin-kle T W IH NG|K AH L', 'shin-ing SH AY|N IH NG', 'sun-shine S AH N|SH AY N',
]) {
  const [spelling, sounds] = entry.split(/ (.*)/);
  const phones = sounds.split('|');
  english.set(spelling.replaceAll('-', ''), spelling.split('-').map((text, i) => ({ text, phonemes: phones[i] })));
}

function splitWord(word: string) {
  const clean = word.replaceAll('-', '');
  const parts = english.get(clean.toLowerCase());
  if (parts && (!word.includes('-') || parts.map(p => p.text).join('-') === word.toLowerCase())) {
    let offset = 0;
    return parts.map(({ text, phonemes }) => {
      const start = offset;
      offset += text.length;
      return { text: clean.slice(start, offset), phonemes };
    });
  }
  return word.split('-').filter(Boolean).map(text => ({ text, phonemes: '' }));
}

export const lyricText = (items: SpeechSyllable[]) => items.map((s, i) => (i ? s.join ? '-' : ' ' : '') + s.text).join('');

// Changing words never rewrites the piano roll. Matching counts keep hand
// timing, expression and any overrides on syllables that haven't changed.
export function syllablesFromText(phrase: string, previous: SpeechSyllable[], length: number): SpeechSyllable[] {
  const words = phrase.replaceAll('’', "'").split(/[\s,.!?;:"“”()–—]+/).filter(Boolean)
    .flatMap(word => splitWord(word).map((part, i) => ({ ...part, join: i > 0 })));
  return words.map(({ text, phonemes, join }, i) => {
    const old = previous[i];
    const syllable = { ...old, text };
    if (join) syllable.join = true;
    else delete syllable.join;
    if (old?.text.toLowerCase() !== text.toLowerCase()) syllable.phonemes = phonemes;
    if (words.length !== previous.length) Object.assign(syllable, equalInterval(length, i, words.length));
    return syllable;
  });
}

// Each chord has one onset. Carry a held voice across shorter harmonies,
// but release consonants before rests so they aren't lost to note-offs.
export function lyricOnsets(notes: PatternNote[], length: number) {
  const ends = new Map<number, number>();
  for (const n of notes) {
    if (n.beat < length) ends.set(n.beat, Math.max(ends.get(n.beat) ?? 0, n.beat + n.duration));
  }
  const starts = [...ends.keys()].sort((a, b) => a - b);
  let end = 0;
  return starts.map((beat, i) => {
    end = Math.max(end, ends.get(beat)!);
    return { beat, duration: Math.min(end, starts[i + 1] ?? length) - beat };
  });
}

export function moveLyricEdge(items: SpeechSyllable[], index: number, beat: number, length: number) {
  const current = items[index], next = items[index + 1];
  const joined = next && Math.abs(next.beat - current.beat - current.duration) < 1e-9;
  const min = Math.min(.015625, current.duration, next?.duration ?? Infinity);
  const end = Math.max(current.beat + min, Math.min(beat, joined ? next.beat + next.duration - min : next?.beat ?? length));
  return items.map((item, i) => {
    if (i === index) return { ...item, duration: end - current.beat };
    if (joined && i === index + 1) return { ...item, beat: end, duration: next.beat + next.duration - end };
    return item;
  });
}
