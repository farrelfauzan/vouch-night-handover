import { Fact } from './facts';
import { addDays, displayDate, hotelClock, SHIFT_END_HOUR } from './shift-window';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * Dates a relative day could mean, counted from when the entry was written, never from the chosen morning.
 * "Tomorrow" written after midnight on a night shift can mean the coming morning or the one after.
 */
export function possibleDates(fact: Fact, offset: string): string[] {
  const { relativeDay, source } = fact;
  if (!relativeDay || relativeDay.day === 'today' || !source.morningDate) return [];

  const isProse = source.kind === 'prose';
  const clock = isProse ? null : hotelClock(source.instant, offset);
  const writtenOn = clock?.date ?? addDays(source.morningDate, -1);
  const mayBeAfterMidnight = clock ? clock.hour < SHIFT_END_HOUR : true;

  if (relativeDay.day === 'tomorrow') {
    if (isProse) return [source.morningDate, addDays(source.morningDate, 1)];
    return mayBeAfterMidnight ? [writtenOn, addDays(writtenOn, 1)] : [addDays(writtenOn, 1)];
  }
  const target = WEEKDAYS.indexOf(relativeDay.day);
  const ahead = (target - new Date(`${writtenOn}T00:00:00Z`).getUTCDay() + 7) % 7;
  return ahead === 0 && !isProse ? [writtenOn, addDays(writtenOn, 7)] : [addDays(writtenOn, ahead)];
}

export function describeRelativeDay(fact: Fact, offset: string): { code: string; message: string } | null {
  const dates = possibleDates(fact, offset);
  if (dates.length === 0) return null;
  const phrase = `"${fact.relativeDay!.phrase}" (${fact.source.id}, logged ${fact.source.logged})`;
  return dates.length === 1
    ? { code: 'date', message: `${phrase} is ${displayDate(dates[0])}.` }
    : {
        code: 'ambiguous_date',
        message: `${phrase} could mean ${displayDate(dates[0])} or ${displayDate(dates[1])}; confirm the date.`,
      };
}
