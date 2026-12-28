import { addDays, isCalendarDate } from './shift-window';

export interface ProseExcerpt {
  id: string;
  /** Exact slice of the prose log. */
  text: string;
  /** Morning on which this night's shift ended; null when no heading says so. */
  morningDate: string | null;
}

export interface SplitProse {
  excerpts: ProseExcerpt[];
  warnings: string[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const DATE_IN_HEADING = new RegExp(
  [
    '(?<iso>\\d{4}-\\d{2}-\\d{2})',
    `(?:(?<wd1>sun|mon|tue|wed|thu|fri|sat)[a-z]*\\.?,?\\s+)?(?:(?<d1>\\d{1,2})(?:st|nd|rd|th)?\\s+(?<m1>${MONTH})(?:,?\\s+(?<y1>\\d{4}))?|(?<m2>${MONTH})\\s+(?<d2>\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(?<y2>\\d{4}))?)`,
    '(?:(?<y3>\\d{4})年)?(?<m3>\\d{1,2})月(?<d3>\\d{1,2})[日号]',
  ].join('|'),
  'gi',
);

/**
 * Splits the log into excerpts p1, p2, ... Each is an exact slice of the input: one bullet or one
 * paragraph. Headings carry the date of the entries below them.
 */
export function splitProse(prose: string, requestedMorning: string, reservedIds = new Set<string>()): SplitProse {
  const excerpts: ProseExcerpt[] = [];
  const warnings: string[] = [];
  let morningDate: string | null = null;
  let sawHeadingDate = false;
  let block: { start: number; end: number } | null = null;
  let next = 1;

  const flush = () => {
    if (!block) return;
    while (reservedIds.has(`p${next}`)) next += 1;
    excerpts.push({ id: `p${next++}`, text: prose.slice(block.start, block.end), morningDate });
    block = null;
  };

  let offset = 0;
  for (const raw of prose.split('\n')) {
    const start = offset;
    offset += raw.length + 1;
    const line = raw.trimEnd();
    const body = line.trimStart();
    const bodyStart = start + (line.length - body.length);
    const end = start + line.length;

    if (body === '' || /^([-*_])\1{2,}$/.test(body)) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(body);
    if (heading) {
      flush();
      const dated = headingMorning(heading[1], requestedMorning);
      if (dated) {
        morningDate = dated.morningDate;
        sawHeadingDate = true;
        if (dated.warning) warnings.push(dated.warning);
      } else if (/\b(night|shift|morning)\s+of\b/i.test(heading[1])) {
        // A new night whose date cannot be read must not inherit the previous night's date.
        morningDate = null;
        warnings.push('A night heading in the prose log has no readable date; its entries are treated as undated.');
      }
      continue;
    }
    // Markdown quotes above the first dated night describe the document, not the shift.
    if (!sawHeadingDate && body.startsWith('>')) {
      flush();
      continue;
    }
    const bullet = /^(?:[-*+•]|\d{1,2}[.)])\s+/.exec(body);
    if (bullet) {
      flush();
      block = { start: bodyStart + bullet[0].length, end };
    } else if (block) {
      block.end = end;
    } else {
      block = { start: bodyStart, end };
    }
  }
  flush();
  return { excerpts, warnings };
}

/** "Night of Wed 27 May → morning Thu 28 May": the last date is the morning. A lone date is the evening. */
function headingMorning(heading: string, requested: string): { morningDate: string; warning?: string } | null {
  const dates = [...heading.matchAll(DATE_IN_HEADING)].flatMap((match) => {
    const g = match.groups!;
    if (g.iso) return isCalendarDate(g.iso) ? [{ date: g.iso, weekday: undefined as string | undefined }] : [];
    const day = Number(g.d1 ?? g.d2 ?? g.d3);
    const name = (g.m1 ?? g.m2)?.slice(0, 3).toLowerCase();
    const month = name ? MONTHS.indexOf(name) + 1 : Number(g.m3);
    const year = g.y1 ?? g.y2 ?? g.y3;
    const date = year ? build(Number(year), month, day) : nearestYear(month, day, requested);
    return date ? [{ date, weekday: g.wd1?.toLowerCase() }] : [];
  });
  if (dates.length === 0) return null;

  const last = dates[dates.length - 1];
  const isMorning = dates.length > 1 || (/\bmorning\b/i.test(heading) && !/\bnight\b/i.test(heading));
  const mismatch = dates.find((d) => d.weekday && WEEKDAYS[new Date(`${d.date}T00:00:00Z`).getUTCDay()] !== d.weekday);
  return {
    morningDate: isMorning ? last.date : addDays(last.date, 1),
    warning: mismatch ? `Prose log heading names a weekday that does not match ${mismatch.date}; verify the night.` : undefined,
  };
}

function build(year: number, month: number, day: number): string | null {
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isCalendarDate(date) ? date : null;
}

function nearestYear(month: number, day: number, requested: string): string | null {
  const year = Number(requested.slice(0, 4));
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(requested));
  return (
    [year - 1, year, year + 1]
      .map((y) => build(y, month, day))
      .filter((d): d is string => d !== null)
      .sort((a, b) => distance(a) - distance(b))[0] ?? null
  );
}
