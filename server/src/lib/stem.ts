/**
 * Упрощённый стеммер русского языка (алгоритм Портера из Snowball): приводит
 * словоформы к общей основе, чтобы поиск «договоры» находил «договора» и «договором».
 * Слова не на кириллице возвращаются как есть.
 */

const VOWELS = 'аеиоуыэюя';

const PERFECTIVE_GERUND = /(ив|ивши|ившись|ыв|ывши|ывшись|(?<=[ая])(в|вши|вшись))$/;
const REFLEXIVE = /(ся|сь)$/;
const ADJECTIVE =
  /(ее|ие|ые|ое|ими|ыми|ей|ий|ый|ой|ем|им|ым|ом|его|ого|ему|ому|их|ых|ую|юю|ая|яя|ою|ею)$/;
const PARTICIPLE = /(ивш|ывш|ующ|(?<=[ая])(ем|нн|вш|ющ|щ))$/;
const VERB =
  /(ила|ыла|ена|ейте|уйте|ите|или|ыли|ей|уй|ил|ыл|им|ым|ен|ило|ыло|ено|ят|ует|уют|ит|ыт|ены|ить|ыть|ишь|ую|ю|(?<=[ая])(ла|на|ете|йте|ли|й|л|ем|н|ло|но|ет|ют|ны|ть|ешь|нно))$/;
const NOUN =
  /(а|ев|ов|ие|ье|е|иями|ями|ами|еи|ии|и|ией|ей|ой|ий|й|иям|ям|ием|ем|ам|ом|о|у|ах|иях|ях|ы|ь|ию|ью|ю|ия|ья|я)$/;
const DERIVATIONAL = /(ост|ость)$/;
const SUPERLATIVE = /(ейш|ейше)$/;

/** Начало области RV: после первой гласной. */
function rvStart(word: string): number {
  for (let index = 0; index < word.length; index += 1) {
    if (VOWELS.includes(word.charAt(index))) return index + 1;
  }
  return word.length;
}

/** Начало области R2: после второй пары «гласная + согласная». */
function r2Start(word: string): number {
  let pairs = 0;
  for (let index = 1; index < word.length; index += 1) {
    const vowelBefore = VOWELS.includes(word.charAt(index - 1));
    const consonant = !VOWELS.includes(word.charAt(index));
    if (vowelBefore && consonant) {
      pairs += 1;
      if (pairs === 2) return index + 1;
    }
  }
  return word.length;
}

export function stemRu(input: string): string {
  const word = input.toLowerCase().replace(/ё/g, 'е');
  if (!/^[а-я]+$/.test(word) || word.length < 4) return word;

  const start = rvStart(word);
  const head = word.slice(0, start);
  let rv = word.slice(start);
  const cut = (pattern: RegExp): boolean => {
    const next = rv.replace(pattern, '');
    if (next === rv) return false;
    rv = next;
    return true;
  };

  if (!cut(PERFECTIVE_GERUND)) {
    cut(REFLEXIVE);
    if (cut(ADJECTIVE)) cut(PARTICIPLE);
    else if (!cut(VERB)) cut(NOUN);
  }
  cut(/и$/);

  const r2 = Math.max(0, r2Start(word) - start);
  if (DERIVATIONAL.test(rv.slice(r2))) rv = rv.replace(DERIVATIONAL, '');

  if (!cut(/ь$/)) {
    cut(SUPERLATIVE);
    rv = rv.replace(/нн$/, 'н');
  }
  return head + rv;
}

const WORD = /[\p{L}\p{N}]+/gu;

export interface TextToken {
  stem: string;
  start: number;
  end: number;
}

/** Слова текста с позициями и основами. */
export function tokenize(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  for (const match of text.matchAll(WORD)) {
    const start = match.index;
    tokens.push({ stem: stemRu(match[0]), start, end: start + match[0].length });
  }
  return tokens;
}

/** Основы слов через пробел — содержимое полнотекстового индекса. */
export function stemText(text: string): string {
  return tokenize(text)
    .map((token) => token.stem)
    .join(' ');
}
