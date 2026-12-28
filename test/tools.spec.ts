import { readFileSync } from 'node:fs';
import { splitProse } from '../src/modules/handover/tools/prose-splitter';
import { expandToSentences, translationIsSafe, verifyQuote } from '../src/modules/handover/tools/quote-verifier';
import { isCalendarDate, isTimestamp, morningOf, shiftWindow } from '../src/modules/handover/tools/shift-window';

const at = (iso: string) => Date.parse(iso);

describe('shift window', () => {
  it('is the 24 hours ending at 07:00 hotel time', () => {
    const w = shiftWindow('2026-05-30', '+08:00');
    expect(new Date(w.end).toISOString()).toBe('2026-05-29T23:00:00.000Z');
    expect(w.end - w.start).toBe(24 * 3_600_000);
  });

  it('assigns instants to the morning that ends their shift, 07:00 included', () => {
    expect(morningOf(at('2026-05-29T23:40:00+08:00'), '+08:00')).toBe('2026-05-30');
    expect(morningOf(at('2026-05-30T07:00:00+08:00'), '+08:00')).toBe('2026-05-30');
    expect(morningOf(at('2026-05-30T07:00:01+08:00'), '+08:00')).toBe('2026-05-31');
    expect(morningOf(at('2026-05-29T22:00:00Z'), '-05:00')).toBe('2026-05-30');
  });

  it('rejects impossible dates and timestamps without an offset', () => {
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isTimestamp('2026-02-30T01:00:00+08:00')).toBe(false);
    expect(isTimestamp('2026-05-30T01:00:00')).toBe(false);
    expect(isTimestamp('2026-05-30T01:00:00+08:00')).toBe(true);
  });
});

describe('prose splitter', () => {
  const prose = readFileSync('data/night-logs.md', 'utf8');

  it('returns exact slices dated by the heading, without the document preamble', () => {
    const { excerpts, warnings } = splitProse(prose, '2026-05-30');
    expect(warnings).toEqual([]);
    expect(excerpts).toHaveLength(11);
    expect(excerpts.every((e) => prose.includes(e.text) && e.morningDate === '2026-05-28')).toBe(true);
    expect(excerpts.some((e) => e.text.includes('prose logs are part of the same'))).toBe(false);
  });

  it('avoids ids already used by events', () => {
    expect(splitProse('one\n\ntwo', '2026-05-30', new Set(['p1'])).excerpts.map((e) => e.id)).toEqual(['p2', 'p3']);
  });

  it.each([
    ['## Night of 2026-05-27', '2026-05-28'],
    ['## Night of May 27th', '2026-05-28'],
    ['## Morning of 28 May 2026', '2026-05-28'],
    ['## 5月27日 夜班', '2026-05-28'],
    ['## Night of 31 Dec → morning 1 Jan', '2026-01-01'],
  ])('reads %s', (heading, expected) => {
    const requested = heading.includes('Jan') ? '2026-01-02' : '2026-05-30';
    expect(splitProse(`${heading}\n\ntext`, requested).excerpts[0].morningDate).toBe(expected);
  });

  it('leaves undated text undated and does not let a new night inherit a date', () => {
    expect(splitProse('just text', '2026-05-30').excerpts[0].morningDate).toBeNull();
    const { excerpts, warnings } = splitProse('## Night of 27 May\n\na\n\n## Night of ???\n\nb', '2026-05-30');
    expect(excerpts.map((e) => e.morningDate)).toEqual(['2026-05-28', null]);
    expect(warnings).toHaveLength(1);
  });

  it('warns when the weekday contradicts the date', () => {
    expect(splitProse('## Night of Mon 27 May\n\na', '2026-05-30').warnings).toHaveLength(1);
  });
});

describe('quote verifier', () => {
  it('accepts only exact substrings', () => {
    expect(verifyQuote('leak stopped', 'the leak stopped.')).toBeNull();
    expect(verifyQuote('Leak stopped', 'the leak stopped.')).toBe('quote_not_in_source');
    expect(verifyQuote(' ', 'a b')).toBe('empty_quote');
    expect(verifyQuote('x', undefined)).toBe('unknown_source');
  });

  it('widens a clipped quote so a negation survives', () => {
    const source = "Booking terms allow a charge. NOT yet charged - leaving for morning team. Name 'J. Suthar' noted.";
    expect(expandToSentences('charged', source)).toBe('Booking terms allow a charge. NOT yet charged - leaving for morning team.'.slice(30));
    expect(expandToSentences('Suthar', source)).toBe("Name 'J. Suthar' noted.");
  });

  it('refuses translations that add numbers', () => {
    expect(translationIsSafe('Room 208 safe will not open', '208 房的客人')).toBe(true);
    expect(translationIsSafe('Room 208 safe, refund SGD 50', '208 房的客人')).toBe(false);
  });
});
