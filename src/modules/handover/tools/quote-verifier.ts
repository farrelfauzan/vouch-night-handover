export type QuoteRejection = 'unknown_source' | 'empty_quote' | 'quote_not_in_source';

/** Exact substring or nothing: no trimming of case, punctuation or whitespace to make a quote fit. */
export function verifyQuote(quote: string, source: string | undefined): QuoteRejection | null {
  if (source === undefined) return 'unknown_source';
  if (quote.trim() === '') return 'empty_quote';
  return source.includes(quote) ? null : 'quote_not_in_source';
}

/**
 * Widens a verified quote to whole sentences, so a clipped quote cannot drop a "not".
 * The result is still an exact slice of the source.
 */
export function expandToSentences(quote: string, source: string): string {
  const from = source.indexOf(quote);
  const boundaries = [0];
  // A sentence ends at .!? followed by space (but not after an initial such as "J."), at CJK stops, or at a newline.
  for (const match of source.matchAll(/(?<!\b\p{Lu})[.!?]+["')\]]*(?=\s)|[。！？]+[”"』」]*|\n/gu)) {
    boundaries.push(match.index + match[0].length);
  }
  boundaries.push(source.length);
  const start = Math.max(...boundaries.filter((b) => b <= from));
  const end = Math.min(...boundaries.filter((b) => b >= from + quote.length));
  return source.slice(start, end).trim();
}

const digits = (text: string) => text.match(/\d+/g) ?? [];

/** A translation is the only model-written text shown. Any number in it must exist in the source. */
export function translationIsSafe(translation: string, source: string): boolean {
  const known = new Set(digits(source));
  return translation.trim() !== '' && digits(translation).every((n) => known.has(n));
}
