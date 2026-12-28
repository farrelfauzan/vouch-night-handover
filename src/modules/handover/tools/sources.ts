import { SourceEntryDto } from '../../extraction/dto/source-entry.dto';
import { EventDto } from '../dto/create-handover.dto';
import { ProseExcerpt } from './prose-splitter';
import { displayDate, hotelClock, morningOf, ShiftWindow, shiftWindow } from './shift-window';

export interface Source {
  id: string;
  kind: 'event' | 'prose';
  text: string;
  type: string | null;
  room: string | null;
  guest: string | null;
  status: string | null;
  /** For ordering. Prose carries no times, so it sorts at the end of its night; undated prose sorts first. */
  instant: number;
  /** Morning that ends this entry's shift; null for undated prose. */
  morningDate: string | null;
  logged: string;
}

const blank = (value?: string | null) => (value?.trim() ? value.trim() : null);

export function eventSource(event: EventDto, offset: string): Source {
  const instant = Date.parse(event.timestamp);
  const clock = hotelClock(instant, offset);
  return {
    id: event.id,
    kind: 'event',
    text: event.description,
    type: blank(event.type),
    room: blank(event.room),
    guest: blank(event.guest),
    status: blank(event.status)?.toLowerCase() ?? null,
    instant,
    morningDate: morningOf(instant, offset),
    logged: `${displayDate(clock.date)} ${clock.time}`,
  };
}

export function proseSource(excerpt: ProseExcerpt, offset: string): Source {
  return {
    id: excerpt.id,
    kind: 'prose',
    text: excerpt.text,
    type: null,
    room: null,
    guest: null,
    status: null,
    instant: excerpt.morningDate ? shiftWindow(excerpt.morningDate, offset).end : Number.NEGATIVE_INFINITY,
    morningDate: excerpt.morningDate,
    logged: excerpt.morningDate ? `night ending ${displayDate(excerpt.morningDate)}` : 'undated',
  };
}

/** Drops everything after the shift end and puts the rest in time order. History before the shift is kept. */
export function upTo(window: ShiftWindow, sources: Source[]): Source[] {
  return sources.filter((s) => s.instant <= window.end).sort((a, b) => a.instant - b.instant);
}

export function toModelInput(source: Source): SourceEntryDto {
  const { id, kind, text, logged, type, room, guest, status } = source;
  return { id, kind, text, logged, type, room, guest, status };
}

/**
 * Events are appended as they happen, so an entry whose shift does not fit its neighbours was logged late or
 * mis-stamped. Finds the fewest entries whose removal leaves the shifts in order.
 */
export function outOfSequence(eventsInFileOrder: Source[]): Set<string> {
  const mornings = eventsInFileOrder.map((s) => s.morningDate ?? '');
  const length: number[] = [];
  const previous: number[] = [];
  let best = -1;
  for (let i = 0; i < mornings.length; i += 1) {
    length[i] = 1;
    previous[i] = -1;
    for (let j = 0; j < i; j += 1) {
      if (mornings[j] <= mornings[i] && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
    if (best < 0 || length[i] > length[best]) best = i;
  }
  const inOrder = new Set<number>();
  for (let i = best; i >= 0; i = previous[i]) inOrder.add(i);
  const outliers = eventsInFileOrder.filter((_, i) => !inOrder.has(i)).map((s) => s.id);
  // A feed that is simply not chronological says nothing about any single entry.
  return new Set(outliers.length <= Math.max(1, eventsInFileOrder.length * 0.2) ? outliers : []);
}
